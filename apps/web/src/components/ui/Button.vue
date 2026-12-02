<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    /** "plain" is the default bordered button and "ghost" is borderless. */
    variant?: "plain" | "primary" | "danger" | "ghost";
    size?: "default" | "small" | "tiny" | "large";
    /** Optional leading glyph. */
    icon?: MaterialSymbol;
    /** Glyph size in px. Defaults to the size tier's icon step. */
    iconSize?: number;
    /** Submit buttons inside forms. Everything else stays a plain button. */
    type?: "button" | "submit" | "reset";
    /** Render as a different element, e.g. a label wrapping a file input. */
    as?: string | Component;
  }>(),
  { variant: "plain", size: "default", iconSize: undefined, type: "button", as: "button" },
);

const ICON_STEPS = { tiny: 16, small: 18, default: 20, large: 22 } as const;

const iconPx = computed(() => props.iconSize ?? ICON_STEPS[props.size]);
</script>

<template>
  <Primitive
    v-bind="$attrs"
    :as="as"
    :type="as === 'button' ? type : undefined"
    class="button"
    :class="{
      'button--primary': variant === 'primary',
      'button--danger': variant === 'danger',
      'button--ghost': variant === 'ghost',
      'button--small': size === 'small',
      'button--tiny': size === 'tiny',
      'button--large': size === 'large',
    }"
  >
    <MsIcon v-if="icon" :name="icon" :size="iconPx" />
    <slot />
  </Primitive>
</template>
