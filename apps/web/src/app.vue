<script setup lang="ts">
import { pushToast } from "~/composables/toasts";
import { matchesShortcut } from "~/lib/keybindings";
import { requestSave } from "~/lib/saveRequest";

const noHover = useCoarsePointer();

const textDirection = useTextDirection();
const dir = computed(() => (textDirection.value === "rtl" ? "rtl" : "ltr"));

function onKeydown(event: KeyboardEvent): void {
  if (!matchesShortcut(event, "save")) return;

  event.preventDefault();
  if (event.repeat) return;

  const saving = requestSave();
  if (!saving) return;

  void saving
    .then((ok) => {
      pushToast(
        ok
          ? { titleKey: "save.saved", variant: "ok", duration: 2000 }
          : { titleKey: "save.failed", variant: "danger", duration: 4000 },
      );
    })
    .catch((cause) => {
      console.error("[save] failed:", cause);
      pushToast({ titleKey: "save.failed", variant: "danger", duration: 4000 });
    });
}

useEventListener("keydown", onKeydown, { capture: true });
</script>

<template>
  <NuxtRouteAnnouncer />
  <ConfigProvider :dir="dir">
    <TooltipProvider
      :delay-duration="500"
      :skip-delay-duration="300"
      :disabled="noHover"
      ignore-non-keyboard-focus
    >
      <NuxtLayout>
        <NuxtPage />
      </NuxtLayout>
      <ConfirmDialogHost />
      <UiToaster />
    </TooltipProvider>
  </ConfigProvider>
</template>
