export interface GraphLabelCandidate {
  id: string;
  text: string;
  x: number;
  y: number;
  priority: number;
}

export interface GraphLabelBounds {
  width: number;
  height: number;
}

export function selectNonOverlappingLabels(
  candidates: GraphLabelCandidate[],
  measure: (text: string) => number,
  labelHeight: number,
  bounds: GraphLabelBounds,
  gap = 4,
): Set<string> {
  const placed: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  const visible = new Set<string>();

  for (const candidate of [...candidates].sort((a, b) => b.priority - a.priority)) {
    const halfWidth = measure(candidate.text) / 2;
    const rect = {
      left: candidate.x - halfWidth - gap,
      top: candidate.y - gap,
      right: candidate.x + halfWidth + gap,
      bottom: candidate.y + labelHeight + gap,
    };
    if (
      rect.right < 0 ||
      rect.bottom < 0 ||
      rect.left > bounds.width ||
      rect.top > bounds.height ||
      placed.some(
        (other) =>
          rect.left < other.right &&
          rect.right > other.left &&
          rect.top < other.bottom &&
          rect.bottom > other.top,
      )
    ) {
      continue;
    }

    visible.add(candidate.id);
    placed.push(rect);
  }

  return visible;
}
