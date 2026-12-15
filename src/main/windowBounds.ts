export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MiniBarPosition {
  x: number;
  y: number;
}

export function resolveMiniBarBounds(
  savedPos: MiniBarPosition | null | undefined,
  displays: Array<{ workArea: DisplayWorkArea }>,
  primaryWorkArea: DisplayWorkArea,
  width = 440,
  height = 50
): DisplayWorkArea & { width: number; height: number } {
  if (
    savedPos &&
    typeof savedPos.x === 'number' &&
    typeof savedPos.y === 'number' &&
    Number.isFinite(savedPos.x) &&
    Number.isFinite(savedPos.y)
  ) {
    for (const disp of displays) {
      const wa = disp.workArea;
      // Ensure at least 60px horizontally and 20px vertically intersect this monitor's workArea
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
  }

  return {
    x: Math.round(primaryWorkArea.x + (primaryWorkArea.width - width) / 2),
    y: primaryWorkArea.y + 8,
    width,
    height
  };
}
