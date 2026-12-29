/** Small taps felt through a phone. */
import type { BirdId } from './birds.ts';

/** Milliseconds on, off, on… Better birds get livelier patterns. */
const patterns = {
  press: [12],
  choose: [6],
  /** A crow touching down on its city. */
  crow: [8],
  flag: [18],
  /** A light pulse as the dashes are laid. It never changes, so it gives nothing away. */
  trace: [6, 214, 6, 214, 6, 214, 6, 214, 6, 214, 6],
  perch: [10],
  tick: [8],
  timeUp: [40, 60, 40],
  copied: [10, 40, 14],
  pigeon: [35],
  turkey: [14, 40, 14],
  cardinal: [14, 45, 20],
  bluejay: [14, 45, 16, 45, 24],
  eagle: [14, 40, 16, 40, 20, 40, 45],
  rare: [14, 40, 14, 40, 14, 40, 14, 40, 60],
} satisfies Record<string, number[]> & Record<BirdId, number[]>;

export type Buzz = keyof typeof patterns;

const isTouch = () => matchMedia('(pointer: coarse)').matches;
const hasSwitch = 'switch' in document.createElement('input');
let pulses: number[] = [];

/**
 * Android vibrates. iPhones can't be told to, but up to iOS 26.4 they tap when a switch is flipped, even by the page
 * itself. Later versions reportedly ignore that, and then nothing happens.
 */
export function buzz(name: Buzz) {
  if (!isTouch()) return;
  if ('vibrate' in navigator) {
    navigator.vibrate(patterns[name]);
    return;
  }
  // The buttons have their own switch, under the finger.
  if (!hasSwitch || name === 'press') return;
  // Never while there is a text box: nothing may come between the player and the keyboard.
  if (document.querySelector('main input[role=combobox]')) return;
  for (const id of pulses) clearTimeout(id);
  pulses = [];
  let at = 0;
  patterns[name].forEach((ms, i) => {
    if (i % 2 === 0) pulses.push(window.setTimeout(flipOnce, at));
    // A tap has a length of its own, so quick ones need more room between them.
    at += i % 2 ? Math.max(ms, 70) : ms;
  });
}

function flipOnce() {
  const label = document.createElement('label');
  label.ariaHidden = 'true';
  label.style.display = 'none';
  label.innerHTML = '<input type="checkbox" switch>';
  document.head.append(label);
  label.click();
  label.remove();
}

/**
 * An iPhone does tap back when a finger flips a real switch. So there, an unseen switch lies over the button, and
 * passes the press on. Screen readers and keyboards still meet only the button.
 */
export function addTap(button: HTMLButtonElement) {
  const flip = document.createElement('input');
  flip.type = 'checkbox';
  if ('vibrate' in navigator || !hasSwitch || !isTouch()) return;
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
