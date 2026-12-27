import {
  NATIVE_OAUTH_METADATA_PATH,
  NATIVE_OAUTH_REDIRECT_URI,
  OAUTH_CLIENT_NAME,
  OAUTH_SCOPES,
} from "@typbase/typing";
import { defineEventHandler } from "nitro/h3";
import { useRuntimeConfig } from "nitro/runtime-config";

export default defineEventHandler(() => {
  const config = useRuntimeConfig();
  const origin = String(config.public.nativeAppUrl || config.public.appUrl).replace(/\/$/, "");

  return {
    client_id: `${origin}${NATIVE_OAUTH_METADATA_PATH}`,
    client_name: OAUTH_CLIENT_NAME,
    client_uri: origin,
    redirect_uris: [NATIVE_OAUTH_REDIRECT_URI],
    response_types: ["code"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
    scope: OAUTH_SCOPES.join(" "),
    dpop_bound_access_tokens: true,
    application_type: "native",
    software_id: "at.typbase.app",
    software_version: "0.1.0",
  };
});
