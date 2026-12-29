/** Small taps felt through a phone. */
import type { BirdId } from './birds.ts';

/** Milliseconds on, off, on… Better birds get livelier patterns. */
const patterns = {
  press: [12],
  choose: [6],
  flag: [18],
  perch: [10],
  tick: [8],
  timeUp: [40, 60, 40],
  copied: [10, 40, 14],
  pigeon: [35],
  turkey: [14, 40, 14],
  cardinal: [14, 45, 20],
  bluejay: [14, 45, 16, 45, 24],
  eagle: [14, 40, 16, 40, 20, 40, 45],
} satisfies Record<string, number[]> & Record<BirdId, number[]>;

/** Android only. iPhones ignore it: Safari has no way for a page to do this by itself. */
export function buzz(name: keyof typeof patterns) {
  if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(patterns[name]);
}

/**
 * An iPhone does tap back when a finger flips a real switch. So there, an unseen switch lies over the button, and
 * passes the press on. Screen readers and keyboards still meet only the button.
 */
export function addTap(button: HTMLButtonElement) {
  const flip = document.createElement('input');
  flip.type = 'checkbox';
  if ('vibrate' in navigator || !('switch' in flip) || !matchMedia('(pointer: coarse)').matches) return;
  flip.setAttribute('switch', '');
  flip.className = 'tap';
  flip.tabIndex = -1;
  flip.ariaHidden = 'true';
  flip.onclick = (event) => {
    event.stopPropagation();
    // After the switch has finished flipping, since the press may remove it from the page.
    setTimeout(() => button.click());
  };
  button.append(flip);
}
