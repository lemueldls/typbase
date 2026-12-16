function useWorkspaceSwitcherState() {
  const open = ref(false);

  function show(): void {
    open.value = true;
  }

  function hide(): void {
    open.value = false;
  }

  return { open, show, hide };
}

export const useWorkspaceSwitcher = createSharedComposable(useWorkspaceSwitcherState);
