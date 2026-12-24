/**
 * Växlar betygskriterier mellan lista och tabell.
 *
 * Markup som skriptet förväntar sig, inom ett rotelement:
 * - .view-toggle[data-view]: knapparna, från GradeViewToggle.astro
 * - .view-content[data-view]: innehållet, från gradereq.astro och jämförelsesidan
 */
export type GradeView = 'list' | 'table';

export function initGradeView(root: HTMLElement, onChange?: (view: GradeView) => void) {
  const toggles = root.querySelectorAll<HTMLButtonElement>('.view-toggle');
  const contents = root.querySelectorAll<HTMLElement>('.view-content');

  const show = (view: GradeView) => {
    toggles.forEach((toggle) => {
      const active = toggle.dataset.view === view;
      toggle.dataset.active = String(active);
      toggle.setAttribute('aria-pressed', String(active));
    });
    contents.forEach((content) => {
      content.style.display = content.dataset.view === view ? '' : 'none';
    });
  };

  toggles.forEach((toggle) => {
    toggle.addEventListener('click', () => {
      const view = toggle.dataset.view as GradeView;
      show(view);
      onChange?.(view);
    });
  });

  return { show };
}
