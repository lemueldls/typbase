<script setup lang="ts">
const model = defineModel<boolean>({ default: false });

withDefaults(
  defineProps<{
    /** Visible label text, though the default slot takes precedence. */
    label?: string;
    /** Accessible name when there is no visible label. */
    ariaLabel?: string;
    disabled?: boolean;
    size?: "default" | "small";
  }>(),
  { label: undefined, ariaLabel: undefined, disabled: false, size: "default" },
);
</script>

<template>
  <Label
    class="ui-switch"
    :class="{
      'ui-switch--disabled': disabled,
      'ui-switch--small': size === 'small',
    }"
  >
    <span v-if="label || $slots.default" class="ui-switch__label">
      <slot>{{ label }}</slot>
    </span>
    <SwitchRoot
      :model-value="model"
      class="ui-switch__track"
      :disabled="disabled"
      :aria-label="!label && !$slots.default ? ariaLabel : undefined"
      @update:model-value="(value) => (model = value === true)"
    >
      <SwitchThumb class="ui-switch__thumb">
        <MsIcon class="ui-switch__check" name="check" :size="14" :weight="600" />
      </SwitchThumb>
    </SwitchRoot>
  </Label>
</template>

<style>
.ui-switch {
  cursor: pointer;

  display: inline flex;
  gap: var(--space-2);
  align-items: center;

  font-size: var(--text-md);
}

.ui-switch--disabled {
  cursor: default;
  opacity: 0.55;
}

.ui-switch__label {
  flex: 1;
}

.ui-switch--small {
  gap: var(--space-1);
  font-size: var(--text-xs);
}

.ui-switch--small .ui-switch__track {
  --switch-h: calc(var(--control-xs) * 0.85);
}

.ui-switch__track {
  --switch-h: var(--control-xs);
  --switch-thumb: calc(var(--switch-h) * 0.78);
  --switch-w: calc(var(--switch-h) * 1.75);
  --switch-pad: calc((var(--switch-h) - var(--switch-thumb) - 2px) / 2);
  --switch-travel: calc(var(--switch-w) - var(--switch-thumb) - var(--switch-pad) * 2 - 2px);

  cursor: pointer;

  display: block flex;
  flex: none;
  align-items: center;

  inline-size: var(--switch-w);
  block-size: var(--switch-h);
  padding: var(--switch-pad);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-full);

  background: var(--color-surface-3);

  transition:
    background var(--motion-base),
    border-color var(--motion-base);
}

.ui-switch__track:hover:not(:disabled) {
  border-color: var(--color-accent);
}

.ui-switch__track[data-state="checked"] {
  border-color: var(--color-accent);
  background: var(--color-accent);
}

.ui-switch__track:disabled {
  cursor: default;
}

.ui-switch__thumb {
  transform-origin: left center;

  display: block grid;
  place-items: center;

  inline-size: var(--switch-thumb);
  block-size: var(--switch-thumb);
  border-radius: 50%;

  background: var(--color-surface);
  box-shadow: var(--shadow-1);

  /* The spring easing overshoots a hair and settles. */
  transition: transform var(--motion-spring);
}

.ui-switch__track[data-state="checked"] .ui-switch__thumb {
  transform-origin: right center;
  transform: translateX(var(--switch-travel));
}

:dir(rtl) .ui-switch__thumb {
  transform-origin: right center;
}

:dir(rtl) .ui-switch__track[data-state="checked"] .ui-switch__thumb {
  transform-origin: left center;
  transform: translateX(calc(-1 * var(--switch-travel)));
}

:dir(rtl) .ui-switch__track:active .ui-switch__thumb {
  transform: translateX(0) scaleX(1.18);
}

:dir(rtl) .ui-switch__track[data-state="checked"]:active .ui-switch__thumb {
  transform: translateX(calc(-1 * var(--switch-travel))) scaleX(1.18);
}

/* Pressed: the thumb stretches toward the end it is heading for, the way a
   physical toggle gives under a finger. */
.ui-switch__track:active .ui-switch__thumb {
  transform: translateX(0) scaleX(1.18);
}

.ui-switch__track[data-state="checked"]:active .ui-switch__thumb {
  transform: translateX(var(--switch-travel)) scaleX(1.18);
}

.ui-switch__check {
  transform: scale(0.3);
  color: var(--color-accent);
  opacity: 0;
  transition:
    opacity var(--motion-fast),
    transform var(--motion-spring);
}

.ui-switch__track[data-state="checked"] .ui-switch__check {
  transform: scale(1);
  opacity: 1;
}
</style>
