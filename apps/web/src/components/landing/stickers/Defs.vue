<template>
  <svg width="0" height="0" style="position: absolute" aria-hidden="true">
    <defs>
      <radialGradient id="lit" cx=".33" cy=".28" r=".8">
        <stop offset="0" stop-color="#fff" stop-opacity=".5" />
        <stop offset=".5" stop-color="#fff" stop-opacity="0" />
        <stop offset="1" stop-color="#000" stop-opacity=".5" />
      </radialGradient>
      <linearGradient id="foil" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#fbe9ae" />
        <stop offset="0.45" stop-color="#c8953c" />
        <stop offset="0.6" stop-color="#fdf0c4" />
        <stop offset="1" stop-color="#a5722a" />
      </linearGradient>
      <linearGradient id="steel" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#8d959c" />
        <stop offset="0.5" stop-color="#f4f6f7" />
        <stop offset="1" stop-color="#7b848c" />
      </linearGradient>
      <filter id="lay" x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" />
        <feColorMatrix values="0 0 0 0 .42 0 0 0 0 .36 0 0 0 0 .3 0 0 0 .55 0" />
        <feComposite in2="SourceAlpha" operator="in" />
        <feBlend in2="SourceGraphic" mode="multiply" result="g" />
        <feGaussianBlur in="SourceAlpha" stdDeviation="2.2" result="h" />
        <feDiffuseLighting in="h" surfaceScale="1.7" diffuseConstant="1.3" result="d">
          <feDistantLight azimuth="225" elevation="50" />
        </feDiffuseLighting>
        <feComposite in2="g" operator="arithmetic" k1="1" result="v" />
        <feSpecularLighting
          in="h"
          surfaceScale="2"
          specularConstant=".18"
          specularExponent="18"
          result="s"
        >
          <feDistantLight azimuth="225" elevation="45" />
        </feSpecularLighting>
        <feComposite in2="SourceAlpha" operator="in" />
        <feComposite in2="v" operator="arithmetic" k2="1" k3="1" />
        <feDropShadow dy="1.1" stdDeviation=".8" flood-opacity=".42" />
      </filter>
      <filter id="st" x="-40%" y="-40%" width="180%" height="180%">
        <feTurbulence type="fractalNoise" baseFrequency="0.08" numOctaves="3" seed="3" result="t" />
        <feMorphology in="SourceAlpha" operator="dilate" radius="4.5" />
        <feDisplacementMap in2="t" scale="5" xChannelSelector="R" yChannelSelector="G" result="m" />
        <feFlood flood-color="#fbf7ec" />
        <feComposite in2="m" operator="in" result="p" />
        <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="2" />
        <feColorMatrix values="0 0 0 0 .55 0 0 0 0 .47 0 0 0 0 .36 0 0 0 .5 0" />
        <feComposite in2="m" operator="in" />
        <feBlend in2="p" mode="multiply" />
        <feDropShadow dx="0.45" dy="1.125" stdDeviation="0.6300000000000001" flood-opacity=".4" />
        <feDropShadow
          dx="1.8"
          dy="5.8500000000000005"
          stdDeviation="4.05"
          flood-opacity=".25"
          result="q"
        />
        <feMerge>
          <feMergeNode in="q" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="paper-edge" x="-3%" y="-50%" width="106%" height="220%">
        <feTurbulence type="fractalNoise" baseFrequency=".08" numOctaves="2" seed="3" result="t" />
        <feMorphology in="SourceAlpha" operator="dilate" radius="3.5" result="d" />
        <feDisplacementMap
          in="d"
          in2="t"
          scale="5"
          xChannelSelector="R"
          yChannelSelector="G"
          result="m"
        />
        <feFlood style="flood-color: var(--paper-edge, #fbf7ec)" />
        <feComposite in2="m" operator="in" result="p" />
        <feTurbulence type="fractalNoise" baseFrequency=".72" numOctaves="1" />
        <feColorMatrix values="0 0 0 0 .55 0 0 0 0 .47 0 0 0 0 .36 0 0 0 .3 0" />
        <feComposite in2="m" operator="in" />
        <feBlend in2="p" mode="multiply" />
        <feDropShadow dx="0.45" dy="1.125" stdDeviation="0.63" flood-opacity=".35" />
        <feDropShadow dx="1.8" dy="5.85" stdDeviation="4.05" flood-opacity=".2" result="q" />
        <feMerge>
          <feMergeNode in="q" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="st2" x="-40%" y="-40%" width="180%" height="180%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.08"
          numOctaves="3"
          seed="11"
          result="t"
        />
        <feMorphology in="SourceAlpha" operator="dilate" radius="4.5" />
        <feDisplacementMap in2="t" scale="5" xChannelSelector="R" yChannelSelector="G" result="m" />
        <feFlood flood-color="#fbf7ec" />
        <feComposite in2="m" operator="in" result="p" />
        <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="2" />
        <feColorMatrix values="0 0 0 0 .55 0 0 0 0 .47 0 0 0 0 .36 0 0 0 .5 0" />
        <feComposite in2="m" operator="in" />
        <feBlend in2="p" mode="multiply" />
        <feDropShadow dx="0.45" dy="1.125" stdDeviation="0.6300000000000001" flood-opacity=".4" />
        <feDropShadow
          dx="1.8"
          dy="5.8500000000000005"
          stdDeviation="4.05"
          flood-opacity=".25"
          result="q"
        />
        <feMerge>
          <feMergeNode in="q" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="big" x="-40%" y="-40%" width="180%" height="180%">
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.022"
          numOctaves="3"
          seed="5"
          result="t"
        />
        <feMorphology in="SourceAlpha" operator="dilate" radius="10" />
        <feDisplacementMap
          in2="t"
          scale="13"
          xChannelSelector="R"
          yChannelSelector="G"
          result="m"
        />
        <feFlood flood-color="#fbf7ec" />
        <feComposite in2="m" operator="in" result="p" />
        <feTurbulence type="fractalNoise" baseFrequency="0.19799999999999998" numOctaves="2" />
        <feColorMatrix values="0 0 0 0 .55 0 0 0 0 .47 0 0 0 0 .36 0 0 0 .5 0" />
        <feComposite in2="m" operator="in" />
        <feBlend in2="p" mode="multiply" />
        <feDropShadow dx="1.0" dy="2.5" stdDeviation="1.4000000000000001" flood-opacity=".4" />
        <feDropShadow dx="4.0" dy="13.0" stdDeviation="9.0" flood-opacity=".25" result="q" />
        <feMerge>
          <feMergeNode in="q" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
  </svg>
</template>
