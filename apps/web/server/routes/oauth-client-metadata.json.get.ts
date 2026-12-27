import {
  OAUTH_CLIENT_NAME,
  OAUTH_METADATA_PATH,
  OAUTH_REDIRECT_PATH,
  OAUTH_SCOPES,
} from "@typbase/typing";
import { clientMetadata } from "airspace/oauth/metadata";
import { defineEventHandler } from "nitro/h3";
import { useRuntimeConfig } from "nitro/runtime-config";

export default defineEventHandler(() => {
  const config = useRuntimeConfig();
  const origin = config.public.appUrl.replace(/\/$/, "");

  return clientMetadata({
    baseUrl: origin,
    redirectPath: OAUTH_REDIRECT_PATH,
    name: OAUTH_CLIENT_NAME,
    scopes: OAUTH_SCOPES,
    metadataPath: OAUTH_METADATA_PATH,
  });
});
