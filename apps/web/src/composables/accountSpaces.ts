import type { WorkspaceInfo, WorkspaceSpaceRef, WorkspaceSpaceRole } from "@typbase/typing";

import { workspaceSpaceRef } from "@typbase/spaces";

import type { PublicProfile } from "~/lib/actor";
import type { WorkspaceSpaceSummary } from "~/lib/atproto";

import { shortDid } from "~/lib/accountHandle";
import { grantedScopeGroups } from "~/lib/accountScopes";
import { fetchPublicProfile } from "~/lib/actor";

/**
 * Workspace spaces visible to the signed-in account. Shared between the sync
 * settings panel and the workspace switcher so both show one list and one
 * account-change refresh.
 */
export function useAccountSpacesState() {
  const { atproto, atprotoStatus, workspaces, activeWorkspaceId, joinWorkspace } = useWorkspace();
  const spaces = ref<WorkspaceSpaceSummary[]>([]);
  const spacesLoading = ref(false);
  const spacesLoaded = ref(false);
  const spacesError = ref("");
  let spacesSequence = 0;

  const syncScopeMissing = computed(
    () =>
      atprotoStatus.value.signedIn &&
      !grantedScopeGroups(atprotoStatus.value.scopes).includes("sync"),
  );

  function localSpace(space: { id: string; ownerDid: string }): WorkspaceInfo | undefined {
    const did = atprotoStatus.value.did;

    return workspaces.value.find((entry) =>
      entry.space
        ? entry.space.ownerDid === space.ownerDid && entry.space.skey === space.id
        : entry.id === space.id && (!did || space.ownerDid === did),
    );
  }

  function isCurrentSpace(space: WorkspaceSpaceSummary): boolean {
    return (
      space.uri === atprotoStatus.value.spaceUri ||
      localSpace(space)?.id === activeWorkspaceId.value
    );
  }

  function spaceRole(space: WorkspaceSpaceSummary): WorkspaceSpaceRole | null {
    const local = localSpace(space);
    if (local?.spaceRole) return local.spaceRole;
    if (space.ownerDid === atprotoStatus.value.did) return "owner";

    return null;
  }

  function spaceName(space: WorkspaceSpaceSummary): string {
    return localSpace(space)?.name || space.name || "";
  }

  function knownSpace(ref: WorkspaceSpaceRef): boolean {
    return workspaces.value.some((entry) =>
      entry.space
        ? entry.space.ownerDid === ref.ownerDid && entry.space.skey === ref.skey
        : entry.id === ref.skey && ref.ownerDid === atprotoStatus.value.did,
    );
  }

  function openSpaceRef(
    ref: WorkspaceSpaceRef,
    role: WorkspaceSpaceRole,
    name: string,
  ): Promise<WorkspaceInfo> {
    return joinWorkspace(ref, role, name);
  }

  function openSpace(space: WorkspaceSpaceSummary): Promise<WorkspaceInfo> {
    const local = localSpace(space);
    const role =
      spaceRole(space) ?? (space.ownerDid === atprotoStatus.value.did ? "owner" : "viewer");
    const name = local?.name || space.name || "";

    return openSpaceRef(workspaceSpaceRef(space.ownerDid, space.id), role, name);
  }

  const profiles = ref<Record<string, PublicProfile | null>>({});
  const profilesLoading = new Set<string>();

  async function loadOwnerProfiles(entries: readonly WorkspaceSpaceSummary[]): Promise<void> {
    const dids = new Set<string>();
    for (const entry of entries) {
      if (entry.ownerDid && entry.ownerDid !== atprotoStatus.value.did) dids.add(entry.ownerDid);
    }
    await Promise.all(
      [...dids].map(async (did) => {
        if (did in profiles.value || profilesLoading.has(did)) return;

        profilesLoading.add(did);
        const resolved = await fetchPublicProfile(did);
        profilesLoading.delete(did);
        profiles.value = { ...profiles.value, [did]: resolved };
      }),
    );
  }

  function actorLabel(did: string | null): string {
    if (!did) return "";
    const current = did === atprotoStatus.value.did;
    const profile = current ? atprotoStatus.value.profile : profiles.value[did];
    if (profile?.displayName) return profile.displayName;
    if (profile?.handle) return `@${profile.handle}`;

    return shortDid(did);
  }

  async function loadSpaces(): Promise<void> {
    const client = atproto.value;
    if (!client || !atprotoStatus.value.signedIn || syncScopeMissing.value) {
      spaces.value = [];
      spacesLoaded.value = false;
      spacesLoading.value = false;
      spacesError.value = "";

      return;
    }

    const sequence = ++spacesSequence;
    const did = atprotoStatus.value.did ?? "";
    const firstLoad = !spacesLoaded.value;
    if (firstLoad) spacesLoading.value = true;
    spacesError.value = "";
    try {
      const next = await client.listWorkspaceSpaces(
        new Set(
          workspaces.value.map((entry) =>
            entry.space ? `${entry.space.ownerDid}:${entry.space.skey}` : `${did}:${entry.id}`,
          ),
        ),
      );
      if (sequence !== spacesSequence) return;
      spaces.value = next;
      void loadOwnerProfiles(next);
    } catch (cause) {
      if (sequence !== spacesSequence) return;
      spacesError.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (sequence === spacesSequence) {
        spacesLoading.value = false;
        spacesLoaded.value = true;
      }
    }
  }

  // Keep the loaded rows on screen while a refresh runs. Only an account
  // change clears them, so surfaces do not collapse and grow on every sync
  // tick.
  watch(
    () =>
      [
        atproto.value,
        atprotoStatus.value.signedIn,
        syncScopeMissing.value,
        atprotoStatus.value.did,
      ] as const,
    (current, previous) => {
      const [client, signedIn, scopeMissing, did] = current;
      if (!client || !signedIn || scopeMissing) {
        spacesSequence++;
        spaces.value = [];
        spacesLoaded.value = false;
        spacesLoading.value = false;
        spacesError.value = "";

        return;
      }
      if (
        previous &&
        previous[0] === client &&
        previous[1] === signedIn &&
        previous[2] === scopeMissing &&
        previous[3] === did
      ) {
        return;
      }
      spacesSequence++;
      spaces.value = [];
      spacesLoaded.value = false;
      spacesLoading.value = false;
      spacesError.value = "";
      void loadSpaces();
    },
    { immediate: true },
  );

  const remoteSpaces = computed(() => spaces.value.filter((space) => !localSpace(space)));

  return {
    spaces,
    spacesLoading,
    spacesLoaded,
    spacesError,
    syncScopeMissing,
    remoteSpaces,
    refreshSpaces: loadSpaces,
    localSpace,
    isCurrentSpace,
    spaceRole,
    spaceName,
    knownSpace,
    openSpaceRef,
    openSpace,
    actorLabel,
  };
}

export const useAccountSpaces = createSharedComposable(useAccountSpacesState);
