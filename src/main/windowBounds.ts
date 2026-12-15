export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowPosition {
  x: number;
  y: number;
}

function clampToWorkArea(
  savedPos: WindowPosition | null | undefined,
  displays: Array<{ workArea: DisplayWorkArea }>,
  width: number,
  height: number
): (DisplayWorkArea & { width: number; height: number }) | null {
  if (
    !savedPos ||
    typeof savedPos.x !== 'number' ||
    typeof savedPos.y !== 'number' ||
    !Number.isFinite(savedPos.x) ||
    !Number.isFinite(savedPos.y)
  ) {
    return null;
  }

  for (const disp of displays) {
    const wa = disp.workArea;
    const horizOverlap =
      Math.min(savedPos.x + width, wa.x + wa.width) - Math.max(savedPos.x, wa.x);
    const vertOverlap =
      Math.min(savedPos.y + height, wa.y + wa.height) - Math.max(savedPos.y, wa.y);
    if (horizOverlap >= 60 && vertOverlap >= 20) {
      const clampedX = Math.round(
        Math.min(Math.max(savedPos.x, wa.x), Math.max(wa.x, wa.x + wa.width - width))
      );
      const clampedY = Math.round(
        Math.min(Math.max(savedPos.y, wa.y), Math.max(wa.y, wa.y + wa.height - height))
      );
      return { x: clampedX, y: clampedY, width, height };
    }
  }
  return null;
}

export function resolveMiniBarBounds(
  savedPos: WindowPosition | null | undefined,
  displays: Array<{ workArea: DisplayWorkArea }>,
  primaryWorkArea: DisplayWorkArea,
  width = 440,
  height = 50
): DisplayWorkArea & { width: number; height: number } {
  const clamped = clampToWorkArea(savedPos, displays, width, height);
  if (clamped) return clamped;

  return {
    x: Math.round(primaryWorkArea.x + (primaryWorkArea.width - width) / 2),
    y: primaryWorkArea.y + 8,
    width,
    height
  };
}

export function resolveHeadsUpBounds(
  savedPos: WindowPosition | null | undefined,
  displays: Array<{ workArea: DisplayWorkArea }>,
  primaryWorkArea: DisplayWorkArea,
  width = 430,
  height = 248
): DisplayWorkArea & { width: number; height: number } {
  const clamped = clampToWorkArea(savedPos, displays, width, height);
  if (clamped) return clamped;

  return {
    x: primaryWorkArea.x + primaryWorkArea.width - width - 18,
    y: primaryWorkArea.y + 18,
    width,
    height
  };
}
