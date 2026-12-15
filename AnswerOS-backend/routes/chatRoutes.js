const express = require("express");
const { chat } = require("../controllers/chatController");
const { authenticate } = require("../middlewares/authMiddleware");
const { chatRateLimiter } = require("../middlewares/rateLimit");

const router = express.Router();
// 10 chat requests / hour / IP
router.post("/", chatRateLimiter, authenticate, chat);

module.exports = router;
