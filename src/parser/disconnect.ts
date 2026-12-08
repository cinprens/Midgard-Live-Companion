// rAthena src/common/packets.hpp (SC_NOTIFY_BAN) and src/char/char_clif.cpp.
// Login refusals and unknown results are not evidence of an interrupted session.
export const DISCONNECT_PACKET = 0x0081;
export function isServerDisconnect(data: Uint8Array): boolean {
  return data.length === 3 && data[0] === DISCONNECT_PACKET && data[1] === 0 &&
    [1, 3, 12, 13, 14, 15].includes(data[2]);
}
