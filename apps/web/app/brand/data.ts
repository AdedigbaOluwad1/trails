import type { ComponentType } from 'react';
import {
  BandsMark,
  ChainMark,
  CometMark,
  LinkMark,
  StackMark,
  StepTMark,
  type MarkProps,
} from '~/components/brand-marks';

export interface Concept {
  id: string;
  name: string;
  idea: string;
  fits: string;
  watch: string;
  Mark: ComponentType<MarkProps>;
}

export const CONCEPTS: readonly Concept[] = [
  {
    id: 'chain',
    name: 'A · Chain',
    idea: 'Four diamonds climbing a diagonal, joined by a thin line. The last one is larger: the decision.',
    fits: 'Same four-stage rhythm as the loader, and it reads as a hash chain. The mark and the progress UI are the same shape.',
    watch: 'Reads as a pen at tile sizes. Check the favicon.',
    Mark: ChainMark,
  },
  {
    id: 'comet',
    name: 'B · Comet',
    idea: 'One solid diamond with a fading trail of smaller ones behind it.',
    fits: 'Literal "trails". Tells the loader story at rest: light that has just passed.',
    watch: 'Reads as a pencil tip at tile sizes, and the fade weakens in one-colour use.',
    Mark: CometMark,
  },
  {
    id: 'link',
    name: 'C · Link · chosen',
    idea: 'Two diamond rings overlapping so the crossing flips, like linked chain links.',
    fits: 'Says tamper-evident and linked records without saying "blockchain".',
    watch: 'Busiest silhouette. Rings thin out at 16px, so the favicon uses the tile.',
    Mark: LinkMark,
  },
  {
    id: 'step-t',
    name: 'D · Step t',
    idea: 'A lowercase t whose crossbar is three diamonds and whose stem ends in a point.',
    fits: 'Ties the mark to the lowercase wordmark. Works as a monogram.',
    watch: 'Reads as a pin or a tie at small sizes.',
    Mark: StepTMark,
  },
  {
    id: 'bands',
    name: 'E · Bands',
    idea: 'One diamond cut into three bands, the way light passes across it in the loader.',
    fits: 'Strongest silhouette, and the orange sweep crosses each band in turn.',
    watch: 'Reads as a rotated menu icon, and a bare diamond is Access territory.',
    Mark: BandsMark,
  },
  {
    id: 'stack',
    name: 'F · Stack',
    idea: 'Three chevrons stacked, each one a record appended to the log.',
    fits: 'Append-only is the product promise.',
    watch: 'Looks like the common layers icon. Least ownable.',
    Mark: StackMark,
  },
];

export const WORDMARKS = [
  {
    id: 'quicksand-slant',
    label: 'Quicksand 700, slanted 8°. Chosen',
    className: 'font-brand font-bold -skew-x-8 tracking-[-0.02em]',
  },
  {
    id: 'quicksand',
    label: 'Quicksand 700, upright',
    className: 'font-brand font-bold tracking-[-0.02em]',
  },
  {
    id: 'nunito-800',
    label: 'Nunito 800 italic',
    className: 'font-nunito font-extrabold italic tracking-[-0.03em]',
  },
  {
    id: 'nunito-900',
    label: 'Nunito 900 italic',
    className: 'font-nunito font-black italic tracking-[-0.03em]',
  },
] as const;
