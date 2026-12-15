// The speed test's tile painter in a worker (see tilePaint.ts): tiles are made here, off the
// page, so the map keeps moving while they are drawn.
import { tilePainter, type PainterAnswer, type PainterAsk } from './tilePaint.ts';

const scope = self as unknown as { postMessage(a: PainterAnswer, transfer: Transferable[]): void; onmessage: ((e: MessageEvent<PainterAsk>) => void) | null };
const answer = tilePainter((a) => scope.postMessage(a, 'bitmap' in a ? [a.bitmap] : []));
scope.onmessage = (e) => void answer(e.data);
