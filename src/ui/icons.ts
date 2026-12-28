import { makeSvg } from '@spaced/core';

export function iconCheck(size = 14): SVGSVGElement {
  return makeSvg(
    [{ tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }],
    size
  );
}

export function iconEdit(size = 16): SVGSVGElement {
  return makeSvg(
    [
      { tag: 'path', attrs: { d: 'M12 20h9' } },
      {
        tag: 'path',
        attrs: { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z' },
      },
    ],
    size
  );
}

export function iconTrash(size = 16): SVGSVGElement {
  return makeSvg(
    [
      { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
      {
        tag: 'path',
        attrs: {
          d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
        },
      },
    ],
    size
  );
}

export function iconGemini(size = 15): SVGSVGElement {
  return makeSvg(
    [
      {
        tag: 'path',
        attrs: {
          d: 'M12 2.5L14.5 9.5L21.5 12L14.5 14.5L12 21.5L9.5 14.5L2.5 12L9.5 9.5Z',
        },
      },
    ],
    size
  );
}

