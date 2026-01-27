import process from "node:process";
import { getCodeVerifier, storeCustomerToken, getCustomerAccountUrls } from "../db.server";

/**
 * Handle OAuth callback from Shopify Customer API
 */
export async function loader({ request }) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const [conversationId, shopId] = (state || "").split("-");

  console.log("[customer-auth] callback.received", {
    conversationId,
    shopId,
    hasCode: Boolean(code),
    hasState: Boolean(state),
    path: url.pathname,
  });

  if (!code) {
    console.log("[customer-auth] callback.missing_code", { conversationId, shopId });
    return new Response(JSON.stringify({ error: "Authorization code is missing" }), { status: 400 });
  }

  try {
    // Exchange code for access token
    const tokenResponse = await exchangeCodeForToken(code, state);
    console.log("[customer-auth] token_exchange.ok", {
      conversationId,
      shopId,
      expiresIn: tokenResponse?.expires_in ?? null,
      tokenType: tokenResponse?.token_type ?? null,
    });

    // Store token in database
    try {
      // Calculate expiration date based on expires_in (seconds)
      const expiresAt = new Date();
      expiresAt.setSeconds(expiresAt.getSeconds() + tokenResponse.expires_in);

      // Store in database with conversation ID
      await storeCustomerToken(
        conversationId,
        tokenResponse.access_token,
        expiresAt
      );

      console.log('Stored customer token in database for conversation:', conversationId);
      console.log("[customer-auth] token_store.ok", {
        conversationId,
        shopId,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      console.error('Failed to store token in database:', error);
      console.error("[customer-auth] token_store.error", {
        conversationId,
        shopId,
        error: error?.message || String(error),
      });
      // Continue anyway to not disrupt user flow
    }

    // Instead of redirecting, return HTML that auto-closes the tab
    return new Response(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Authentication Successful</title>
        <script>
          window.onload = function() {
            // Show success message briefly before closing
            document.getElementById('message').style.display = 'block';
            // Close the tab after a short delay
            setTimeout(function() {
              window.close();
              // In case window.close() doesn't work (common in some browsers)
              document.getElementById('fallback').style.display = 'block';
            }, 1500);
          }
        </script>
        <style>
          body { font-family: system-ui, sans-serif; text-align: center; padding-top: 100px; }
          #message { display: none; }
          #fallback { display: none; margin-top: 20px; }
          .success { color: green; font-size: 18px; }
        </style>
      </head>
      <body>
        <div id="message">
          <h2>Authentication Successful!</h2>
          <p class="success">You've been authenticated successfully</p>
          <p>This window will close automatically.</p>
        </div>
        <div id="fallback">
          <p>If this window didn't close automatically, you can close it and return to your conversation.</p>
        </div>
      </body>
      </html>
    `, {
      headers: {
        "Content-Type": "text/html"
      }
    });
  } catch (error) {
    console.error("Error exchanging code for token:", error);
    console.log("shopId", shopId);
    console.error("[customer-auth] callback.error", {
      conversationId,
      shopId,
      error: error?.message || String(error),
    });
    return new Response(JSON.stringify({ error: "Failed to obtain access token" }), { status: 500 });
  }
}

/**
 * Exchange authorization code for access token
 * @param {string} code - The authorization code
 * @returns {Promise<Object>} - The token response
 */
async function exchangeCodeForToken(code, state) {
  const clientId = process.env.SHOPIFY_API_KEY;
  const [conversationId, shopId] = state.split("-");
  if (!clientId || !shopId) {
    throw new Error("SHOPIFY_CLIENT_ID and SHOPIFY_SHOP_ID environment variables are required");
  }

  const redirectUri = process.env.REDIRECT_URL;

  // Correct token URL format
  const tokenUrl = await getTokenUrl(conversationId);

  if (!tokenUrl) {
    console.log("[customer-auth] token_exchange.tokenUrl_missing", { conversationId, shopId });
    throw new Error("Token URL not found");
  }

  // Get the code verifier that corresponds to this authorization request from database
  let codeVerifier = "";
  try {
    const verifierRecord = await getCodeVerifier(state);
    if (verifierRecord) {
      codeVerifier = verifierRecord.verifier;
    } else {
      console.warn("Code verifier not found for state:", state);
      // Proceed anyway, since we might be using an older flow without PKCE
    }
  } catch (error) {
    console.error("Error retrieving code verifier:", error);
    // Proceed anyway and attempt the token exchange
  }

  const requestBody = {
    grant_type: "authorization_code",
    client_id: clientId,
    code: code,
    redirect_uri: redirectUri
  };

  // Add code_verifier if we have it
  if (codeVerifier) {
    requestBody.code_verifier = codeVerifier;
  }

  // Format the request as x-www-form-urlencoded instead of JSON
  const formData = new URLSearchParams();
  for (const [key, value] of Object.entries(requestBody)) {
    formData.append(key, value);
  }

  console.log("[customer-auth] token_exchange.request", {
    conversationId,
    shopId,
    tokenUrl,
    hasRedirectUri: Boolean(redirectUri),
    hasCodeVerifier: Boolean(codeVerifier),
  });

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: formData
  });

  if (!response.ok) {
    console.log("Request id", response.headers.get("x-request-id"));
    console.log("conversation_id", conversationId);
    const errorText = await response.text();
    console.error("[customer-auth] token_exchange.http_error", {
      conversationId,
      shopId,
      status: response.status,
      requestId: response.headers.get("x-request-id"),
      body: String(errorText).slice(0, 500),
    });
    throw new Error(`Token exchange failed: ${response.status} ${errorText}`);
  }

  return response.json();
}

/**
 * Get the token URL from the customer account URL
 * @param {string} conversationId - The conversation ID
 * @returns {Promise<string|null>} - The token URL or null if not found
 */
async function getTokenUrl(conversationId) {
  const { tokenUrl } = await getCustomerAccountUrls(conversationId);
  return tokenUrl;
}
