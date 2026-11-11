import Svg, { Path } from 'react-native-svg';
import type { ImportFile } from './DocumentImportPanel';

// Tabler Icons (MIT), see assets/documents/tabler/LICENSE.
const paths = {
  pdf: ['M14 3v4a1 1 0 0 0 1 1h4', 'M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4', 'M5 18h1.5a1.5 1.5 0 0 0 0 -3h-1.5v6', 'M17 18h2', 'M20 15h-3v6', 'M11 15v6h1a2 2 0 0 0 2 -2v-2a2 2 0 0 0 -2 -2h-1'],
  docx: ['M14 3v4a1 1 0 0 0 1 1h4', 'M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4', 'M2 15v6h1a2 2 0 0 0 2 -2v-2a2 2 0 0 0 -2 -2h-1', 'M17 16.5a1.5 1.5 0 0 0 -3 0v3a1.5 1.5 0 0 0 3 0', 'M9.5 15a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1 -3 0v-3a1.5 1.5 0 0 1 1.5 -1.5', 'M19.5 15l3 6', 'M19.5 21l3 -6'],
  text: ['M14 3v4a1 1 0 0 0 1 1h4', 'M16.5 15h3', 'M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4', 'M4.5 15h3', 'M6 15v6', 'M18 15v6', 'M10 15l4 6', 'M10 21l4 -6'],
  markdown: ['M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10', 'M7 15v-6l2 2l2 -2v6', 'M14 13l2 2l2 -2m-2 2v-6'],
  image: ['M15 8h.01', 'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12', 'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5', 'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3'],
};
const colors = { pdf: '#B63428', docx: '#285A9F', markdown: '#656079', text: '#64594D', image: '#477D5B' };

export function DocumentFileIcon({ kind }: { kind: ImportFile['kind'] }) {
  return <Svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke={colors[kind]}
    strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
    {paths[kind].map(path => <Path key={path} d={path} />)}
  </Svg>;
}
