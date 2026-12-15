const fs = require("fs");
const path = require("path");
const { Pinecone } = require("@pinecone-database/pinecone");
const { cloudinary, uploadBuffer, FOLDER_NAME } = require("../config/cloudinary");
const { processJob } = require("../workers/ragWorker");
const logger = require("../config/logger");

const PLAYBOOK_FILENAME = "Customer_Support_AI_Agent_Playbook.docx";
const PLAYBOOK_PATH = path.join(__dirname, "..", "assets", PLAYBOOK_FILENAME);

async function clearPinecone() {
  const apiKey = process.env.PINECONE_API_KEY;
  const indexName = process.env.PINECONE_INDEX;
  if (!apiKey || !indexName) {
    throw new Error("PINECONE_API_KEY and PINECONE_INDEX are required");
  }

  const pinecone = new Pinecone({ apiKey });
  const index = pinecone.Index(indexName);
  const namespace = (process.env.PINECONE_NAMESPACE || "").trim();

  logger.pinecone(
    `Deleting all vectors from index "${indexName}"${namespace ? ` (namespace: ${namespace})` : ""}...`
  );

  if (namespace) {
    await index.namespace(namespace).deleteAll();
  } else {
    await index.deleteAll();
  }

  logger.pinecone("Pinecone index cleared.");
  return { index: indexName, namespace: namespace || null };
}

async function clearCloudinaryFolder() {
  const folder = FOLDER_NAME;
  const deleted = { image: 0, raw: 0, video: 0 };

  for (const resourceType of ["image", "raw", "video"]) {
    try {
      const result = await cloudinary.api.delete_resources_by_prefix(folder, {
        resource_type: resourceType,
        invalidate: true,
      });
      const count = Object.keys(result.deleted || {}).length;
      deleted[resourceType] = count;
      logger.cloudinary(`Cleared ${count} ${resourceType} resources under "${folder}/"`);
    } catch (err) {
      // Empty folder / missing prefix is fine
      if (err?.http_code === 404) continue;
      logger.cloudinary(`Cloudinary ${resourceType} cleanup note: ${err.message}`);
    }
  }

  try {
    await cloudinary.api.delete_folder(folder);
  } catch {
    // Folder may already be gone or not empty of derived assets
  }

  return { folder, deleted };
}

async function seedPlaybookDocument({ tenantId = "default" } = {}) {
  if (!fs.existsSync(PLAYBOOK_PATH)) {
    throw new Error(`Playbook not found at ${PLAYBOOK_PATH}`);
  }

  const buffer = fs.readFileSync(PLAYBOOK_PATH);
  const docId = `doc_weekly_playbook_${Date.now()}`;

  logger.cloudinary(`Uploading weekly playbook "${PLAYBOOK_FILENAME}" to "${FOLDER_NAME}"...`);
  const uploadResult = await uploadBuffer(buffer, {
    folder: FOLDER_NAME,
    resource_type: "raw",
    public_id: path.parse(PLAYBOOK_FILENAME).name,
    overwrite: true,
    invalidate: true,
  });

  const job = {
    docId,
    tenantId,
    cloudinaryUrl: uploadResult.secure_url,
    publicId: uploadResult.public_id,
    mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    originalName: PLAYBOOK_FILENAME,
  };

  await processJob(job, buffer);

  return {
    docId,
    tenantId,
    publicId: uploadResult.public_id,
    cloudinaryUrl: uploadResult.secure_url,
    bytes: buffer.length,
  };
}

/**
 * Sunday midnight reset:
 * 1) wipe Pinecone vectors
 * 2) wipe Cloudinary folder
 * 3) re-upload + index assets/Customer_Support_AI_Agent_Playbook.docx
 */
async function resetWeeklyKnowledgeBase({ tenantId = "default" } = {}) {
  const pinecone = await clearPinecone();
  const cloudinaryResult = await clearCloudinaryFolder();
  const seeded = await seedPlaybookDocument({ tenantId });
  return { pinecone, cloudinary: cloudinaryResult, seeded };
}

module.exports = {
  resetWeeklyKnowledgeBase,
  PLAYBOOK_FILENAME,
  PLAYBOOK_PATH,
};
