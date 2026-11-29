// Adhikaar runtime configuration.
// API_BASE: base URL of the deployed API Gateway HTTP API (no trailing slash),
// e.g. "https://abc123.execute-api.ap-south-1.amazonaws.com". "" => demo/offline mode.
export const CONFIG = {
  API_BASE: "https://ijbf0vlc6d.execute-api.ap-south-1.amazonaws.com",
  APP_NAME: "Adhikaar",
  REQUEST_TIMEOUT_MS: 8000,
  MAX_UPLOAD_BYTES: 5 * 1024 * 1024,
};
