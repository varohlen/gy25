/**
 * Sajtens färgsystem (VIK-174): blått betyder GY11 och grönt betyder GY25. Allt annat är grått.
 * Skillnaden ska aldrig bara synas genom färgen, så skriv alltid ut GY11 eller GY25 också.
 * Klasserna skrivs ut i sin helhet så att Tailwind hittar dem.
 */
export const versionColors = {
  gy11: {
    text: 'text-blue-700',
    hoverText: 'hover:text-blue-700',
    groupHoverText: 'group-hover:text-blue-700',
    header: 'bg-blue-50',
    card: 'bg-blue-50 hover:bg-blue-100',
    active: 'bg-blue-700 text-white',
    focus: 'focus:ring-blue-700 focus:border-blue-700',
  },
  gy25: {
    text: 'text-emerald-700',
    hoverText: 'hover:text-emerald-700',
    groupHoverText: 'group-hover:text-emerald-700',
    header: 'bg-emerald-50',
    card: 'bg-emerald-50 hover:bg-emerald-100',
    active: 'bg-emerald-700 text-white',
    focus: 'focus:ring-emerald-700 focus:border-emerald-700',
  },
} as const;
