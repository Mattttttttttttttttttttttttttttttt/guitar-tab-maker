export const TECHNIQUES = [
  { type: 'hammer', label: 'Hammer-on', mark: 'H', needsPrevious: true },
  { type: 'pull', label: 'Pull-off', mark: 'P', needsPrevious: true },
  { type: 'slide', label: 'Slide', mark: 'S', needsPrevious: true },
  { type: 'bend', label: 'Bend', mark: '↑' },
  { type: 'vibrato', label: 'Vibrato', mark: '~' },
  { type: 'tie', label: 'Tie', mark: '⌒', needsPrevious: true },
];

export const TECHNIQUE_MARKS = Object.fromEntries(TECHNIQUES.map(technique => [technique.type, technique.mark]));
