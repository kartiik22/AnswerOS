import { useEffect } from "react";

const APP_NAME = "AnswerOS";

export default function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | ${APP_NAME}` : `${APP_NAME} | AI Customer Support Assistant`;
  }, [title]);
}
