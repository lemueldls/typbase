/** Atmosphere account providers offered for sign-in and signup. */
export type AccountProviderId = "blacksky" | "bluesky" | "eurosky" | "northsky" | "atpassport";

export interface AccountProvider {
  id: Exclude<AccountProviderId, "atpassport">;
  name: string;
  /** OAuth entryway or PDS URL. The OAuth client resolves its authorization server. */
  serviceUrl: string;
  canCreate: boolean;
  aboutKey?: string;
}

export interface SignupProvider extends AccountProvider {
  aboutKey: string;
}

export const LOGIN_PROVIDERS: readonly AccountProvider[] = [
  {
    id: "blacksky",
    name: "Blacksky",
    serviceUrl: "https://blacksky.app",
    canCreate: true,
    aboutKey: "account.aboutBlacksky",
  },
  {
    id: "bluesky",
    name: "Bluesky",
    serviceUrl: "https://bsky.social",
    canCreate: true,
    aboutKey: "account.aboutBluesky",
  },
  {
    id: "eurosky",
    name: "Eurosky",
    serviceUrl: "https://eurosky.social",
    canCreate: true,
    aboutKey: "account.aboutEurosky",
  },
];

export const SIGNUP_PROVIDERS: readonly SignupProvider[] = LOGIN_PROVIDERS.filter(
  (provider): provider is SignupProvider => provider.canCreate && Boolean(provider.aboutKey),
);

/** Directory for people whose provider is not in the curated list. */
export const ACCOUNT_PROVIDER_DIRECTORY_URL = "https://atmosphereaccount.com/hosts";
