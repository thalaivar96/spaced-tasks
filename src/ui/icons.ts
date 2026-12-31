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

export function iconChecklist(size = 18): SVGSVGElement {
  return makeSvg(
    [
      { tag: 'path', attrs: { d: 'M3.5 7.5L5.5 9.5L9.5 5.5' } },
      { tag: 'path', attrs: { d: 'M12 7.5H20.5' } },
      { tag: 'path', attrs: { d: 'M3.5 16.5L5.5 18.5L9.5 14.5' } },
      { tag: 'path', attrs: { d: 'M12 16.5H20.5' } },
    ],
    size
  );
}

export function iconPin(size = 15): SVGSVGElement {
  return makeSvg(
    [
      { tag: 'line', attrs: { x1: '12', y1: '17', x2: '12', y2: '22' } },
      {
        tag: 'path',
        attrs: {
          d: 'M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z',
        },
      },
    ],
    size
  );
}

