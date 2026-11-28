import { mountNav } from '../nav.js';
import { mountLibraryPanels } from '../editor/panels.js';
import { getLibrary, saveLibrary } from '../store.js';

mountNav();

const library = getLibrary();
const panels = mountLibraryPanels(document.getElementById('library'), {
  read: () => library,
  change: fn => {
    fn(library);
    saveLibrary(library);
    panels.render();
  },
  usages: () => [],
  expanded: true,
  removeLabel: 'Delete',
  removeScope: 'from the library',
});
