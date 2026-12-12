export type PreviewLayerAlignment = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom';

export interface PreviewLayerBounds {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreviewLayerPosition {
  id: string;
  x: number;
  y: number;
}

/**
 * Align one layer to the composition frame, or align multiple layers to the
 * corresponding outer edge / center of their combined selection bounds.
 * Positions are layer-center coordinates in composition space.
 */
export function computePreviewLayerAlignment(
  items: PreviewLayerBounds[],
  alignment: PreviewLayerAlignment,
  compositionWidth: number,
  compositionHeight: number,
): PreviewLayerPosition[] {
  const valid = items.filter((item) =>
    [item.x, item.y, item.width, item.height].every(Number.isFinite) &&
    item.width >= 0 && item.height >= 0
  );
  if (!valid.length || !Number.isFinite(compositionWidth) || !Number.isFinite(compositionHeight) ||
      compositionWidth <= 0 || compositionHeight <= 0) return [];

  const left = Math.min(...valid.map((item) => item.x - item.width / 2));
  const right = Math.max(...valid.map((item) => item.x + item.width / 2));
  const top = Math.min(...valid.map((item) => item.y - item.height / 2));
  const bottom = Math.max(...valid.map((item) => item.y + item.height / 2));
  const groupCenterX = (left + right) / 2;
  const groupCenterY = (top + bottom) / 2;
  const single = valid.length === 1;

  return valid.map((item) => {
    let x = item.x;
    let y = item.y;
    switch (alignment) {
      case 'left': x = single ? -compositionWidth / 2 + item.width / 2 : left + item.width / 2; break;
      case 'center-x': x = single ? 0 : groupCenterX; break;
      case 'right': x = single ? compositionWidth / 2 - item.width / 2 : right - item.width / 2; break;
      case 'top': y = single ? -compositionHeight / 2 + item.height / 2 : top + item.height / 2; break;
      case 'center-y': y = single ? 0 : groupCenterY; break;
      case 'bottom': y = single ? compositionHeight / 2 - item.height / 2 : bottom - item.height / 2; break;
    }
    return { id: item.id, x, y };
  });
}
