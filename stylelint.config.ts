import type { Config } from "stylelint";

export default {
  defaultSeverity: "warning",
  extends: [
    "stylelint-config-standard",
    "stylelint-config-modern",
    "stylelint-config-clean-order",
    "stylelint-config-recommended-vue",
  ],
  rules: {
    "value-keyword-case": null,
    "no-duplicate-selectors": null,
    "no-descending-specificity": null,

    "custom-property-empty-line-before": [
      "always",
      {
        except: ["first-nested"],
        ignore: ["after-comment", "after-custom-property", "inside-single-line-block"],
      },
    ],
    "selector-id-pattern": [
      "^(?:__nuxt|__layout|[a-z](?:[-]?[a-z0-9]+)*(?:__[a-z0-9](?:[-]?[a-z0-9]+)*)?(?:--[a-z0-9](?:[-]?[a-z0-9]+)*)?)$",
      {
        message: (selector: string) =>
          `Expected id selector "${selector}" to match BEM pattern, kebab-case, or #__nuxt`,
      },
    ],
    "selector-class-pattern": [
      "^(?:[a-z](?:[-]?[a-z0-9]+)*(?:__[a-z0-9](?:[-]?[a-z0-9]+)*)?(?:--[a-z0-9](?:[-]?[a-z0-9]+)*)?|(?:cm|tok)-[a-zA-Z0-9-]+)$",
      {
        resolveNestedSelectors: true,
        message: (selector: string) =>
          `Expected class selector "${selector}" to match BEM pattern (block__element--modifier)`,
      },
    ],

    "color-no-hex": null,
    "function-disallowed-list": ["hsl", "hsla", "hwb", "lab", "lch", "rgba"],
  },
} satisfies Config;
