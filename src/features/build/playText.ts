/** A pair's play in words, one line per turn. */
import type { PairPlay } from './pairPlay';

export function playText(play: PairPlay, names: [string, string], target: string): string[] {
  const lines: string[] = [];
  const last = play.steps.length - 1;
  for (let turn = 1; turn <= 3; turn++) {
    const parts = play.steps.flatMap((s, i) => {
      if (s.turn !== turn) return [];
      const who = names[s.who];
      if (play.koTurn === turn && i === last) return [`${who} KOs it with ${s.move}`];
      switch (s.kind) {
        case 'fakeOut':
          return [`${who} uses Fake Out so it can't move`];
        case 'redirect':
          return [`${who} uses ${s.move} to take the hits`];
        case 'tailwind':
        case 'trickRoom':
          return [`${who} sets ${s.move}`];
        case 'slow':
          return [`${who} slows it with ${s.move}`];
        case 'helpingHand':
          return [`${who} uses Helping Hand`];
        default:
          return [`${who} hits it with ${s.move}`];
      }
    });
    if (parts.length) lines.push(`${parts.join(', then ')}.`);
  }
  if (!play.koTurn) lines.push(`${target} is still standing after three turns.`);
  else if (play.steps.length === 1) lines[0] += ` ${names[1 - play.steps[0].who]} is free to act on its partner.`;
  return lines;
}
