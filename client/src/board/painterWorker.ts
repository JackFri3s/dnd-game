// The tile painter in a worker (see painter.ts): tiles are made here, off the page, so the map
// keeps moving while they are painted.
import { tilePainter, type PainterAnswer, type PainterAsk } from './painter.ts';

const scope = self as unknown as { postMessage(a: PainterAnswer, transfer: Transferable[]): void; onmessage: ((e: MessageEvent<PainterAsk>) => void) | null };
const answer = tilePainter((a) => scope.postMessage(a, 'bitmap' in a ? [a.bitmap] : []));
scope.onmessage = (e) => answer(e.data);
