/**
 * Authentication service for handling OAuth and PKCE flows
 */
import { webcrypto as nodeCrypto } from "node:crypto";

function authLog(message, meta) {
  // One-line logs are easiest to scan in Fly logs
  // eslint-disable-next-line no-console
  console.log(`[customer-auth] ${message}`, meta || "");
}

function authErr(message, error, meta) {
  // eslint-disable-next-line no-console
  console.error(`[customer-auth] ${message}`, meta || "", error);
}

/**
 * Generate authorization URL for the customer
 * @param {string} conversationId - The conversation ID to track the auth flow
 * @returns {Promise<Object>} - Object containing the auth URL and conversation ID
 */
export async function generateAuthUrl(conversationId, shopId) {
  const { storeCodeVerifier } = await import('./db.server');

  // Generate authorization URL for the customer
  const clientId = process.env.SHOPIFY_API_KEY;
  const scope = "customer-account-mcp-api:full";
  const responseType = "code";

  // Redirect URI must be a fully qualified URL and must match the value
  // configured in Shopify customer_authentication redirect URIs.
  // We prefer constructing it from SHOPIFY_APP_URL to avoid misconfigured REDIRECT_URL.
  const appUrl = process.env.SHOPIFY_APP_URL
    ? process.env.SHOPIFY_APP_URL.replace(/\/$/, "")
    : "";

  let redirectUri = appUrl ? `${appUrl}/auth/callback` : undefined;

  if (process.env.REDIRECT_URL) {
    try {
      const parsed = new URL(process.env.REDIRECT_URL);
      // If REDIRECT_URL's host doesn't match our app host, it's likely misconfigured.
      // Example of bad value seen in logs: https://chat-test-winter-log-808/auth/callback
      // (missing .fly.dev)
      if (appUrl) {
        const appHost = new URL(appUrl).host;
        if (parsed.host === appHost) {
          redirectUri = parsed.toString();
        } else {
          authLog("redirectUri.override_ignored_host_mismatch", {
            conversationId,
            envRedirectUrl: process.env.REDIRECT_URL,
            appUrl,
          });
        }
      } else {
        redirectUri = parsed.toString();
      }
    } catch {
      authLog("redirectUri.override_ignored_invalid", {
        conversationId,
        envRedirectUrl: process.env.REDIRECT_URL,
      });
    }
  }

  // Include the conversation ID and shop ID in the state parameter for tracking
  const state = `${conversationId}-${shopId}`;

  authLog("generateAuthUrl.start", {
    conversationId,
    shopId,
    state,
    hasClientId: Boolean(clientId),
    redirectUri,
  });

  // Generate code verifier and challenge
  const verifier = generateCodeVerifier();
  const challenge = await generateCodeChallenge(verifier);

  // Store the code verifier in the database
  try {
    await storeCodeVerifier(state, verifier);
    authLog("pkce.storeCodeVerifier.ok", { conversationId, state });
  } catch (error) {
    authErr("pkce.storeCodeVerifier.error", error, { conversationId, state });
  }

  // Set code_challenge and code_challenge_method parameters
  const codeChallengeMethod = "S256";
  const baseAuthUrl = await getBaseAuthUrl(conversationId);

  if (!baseAuthUrl) {
    authLog("getBaseAuthUrl.missing", { conversationId });
    throw new Error('Base auth URL not found');
  }

  authLog("getBaseAuthUrl.ok", { conversationId, baseAuthUrl });

  // Construct the authorization URL with hardcoded shop ID
  const authUrl = `${baseAuthUrl}?client_id=${clientId}&scope=${encodeURIComponent(scope)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=${responseType}&state=${state}&code_challenge=${challenge}&code_challenge_method=${codeChallengeMethod}`;

  // Don't log the full authUrl (contains code_challenge); log only safe bits
  authLog("generateAuthUrl.ok", {
    conversationId,
    state,
    codeChallengeMethod,
  });

  return {
    url: authUrl,
    conversation_id: conversationId
  };
}

/**
 * Get the base auth URL from the customer MCP API URL
 * @param {string} conversationId - The conversation ID to track the auth flow
 * @returns {Promise<string|null>} - The base auth URL or null if not found
 */
async function getBaseAuthUrl(conversationId) {
  const { getCustomerAccountUrls } = await import('./db.server');
  const { authorizationUrl } = await getCustomerAccountUrls(conversationId);

  return authorizationUrl;
}

/**
 * Generate a code verifier for PKCE
 * @returns {string} - The generated code verifier
 */
export function generateCodeVerifier() {
  const array = new Uint8Array(32);
  nodeCrypto.getRandomValues(array);
  const randomString = convertBufferToString(array);
  return base64UrlEncode(randomString);
}

/**
 * Generate a code challenge from a verifier
 * @param {string} verifier - The code verifier
 * @returns {Promise<string>} - The generated code challenge
 */
export async function generateCodeChallenge(verifier) {
  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const digestOp = await nodeCrypto.subtle.digest('SHA-256', data);
  const hash = convertBufferToString(digestOp);
  return base64UrlEncode(hash);
}

/**
 * Convert a buffer to a string
 * @param {ArrayBuffer} buffer - The buffer to convert
 * @returns {string} - The converted string
 */
function convertBufferToString(buffer) {
  const uintArray = new Uint8Array(buffer);
  const numberArray = Array.from(uintArray);
  return String.fromCharCode.apply(null, numberArray);
}

/**
 * Encode a string in base64url format
 * @param {string} str - The string to encode
 * @returns {string} - The encoded string
 */
function base64UrlEncode(str) {
  // Convert binary string to base64 using Buffer (works on Node 18+)
  let base64 = Buffer.from(str, "binary").toString("base64");

  // Make base64 URL-safe by replacing characters
  base64 = base64.replace(/\+/g, "-")
                 .replace(/\//g, "_")
                 .replace(/=+$/, ""); // Remove any trailing '=' padding

  return base64;
}
