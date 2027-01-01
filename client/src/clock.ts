// The server's clock, as near as this device knows it (its own may be wrong): every screen goes by
// it for what they work out together (the villagers' errands).

let skew = 0;
export const heardClock = (now: number) => void (skew = now - Date.now());
export const serverNow = () => Date.now() + skew;
