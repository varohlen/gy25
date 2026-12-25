/**
 * besok: räknar sidvisningar och händelser på servern, utan att spara något om besökaren.
 *
 * Samma fil används i alla projekt, så att raderna har samma format överallt. Källan finns i repot `besok`
 * (`modul/besok.ts`). Ändra den där och kopiera den sedan till projekten med `pnpm kopiera`.
 *
 * Det som sparas per rad: sajt, sökväg, land, referensdomän, grov enhetstyp och om det är en bot.
 * Aldrig IP-adress, hela user agent-strängen, något hashvärde eller något id. Inga kakor.
 *
 * Filen har inga beroenden och använder bara webbstandarder, så den kör i en Worker, i SvelteKit på
 * Cloudflare och i Node (testerna).
 */

/** Formatets version. Höj den bara om fältens ordning eller betydelse ändras. Sparas i varje rad. Panelen läser den inte än. */
export const FORMAT = 1;

/** Det enda vi använder av Workers Analytics Engine. Skrivs ut här så att modulen inte behöver Cloudflares typer. */
export interface Dataset {
	writeDataPoint(punkt: { indexes?: string[]; blobs?: string[]; doubles?: number[] }): void;
}

export type Typ = 'sida' | 'handelse';
/** Var raden kommer ifrån: servern svarade på en HTML-sida, eller sidan skickade en signal (`/api/sida`, `/api/handelse`). */
export type Signal = 'server' | 'klient';
export type Enhet = 'mobil' | 'surfplatta' | 'dator' | 'okand';

/** En rad i datasetet, innan den blir en datapunkt. */
export interface Rad {
	sajt: string;
	typ: Typ;
	signal: Signal;
	/** Sökvägen utan frågedel, till exempel `/skog`. */
	sokvag: string;
	/** Tvåställig landskod ur `request.cf.country`, eller `XX`. */
	land: string;
	/** Referensdomänen vid en ingång utifrån (`google.com`), `direkt` utan referens, annars tom. */
	kalla: string;
	enhet: Enhet;
	/** Händelsens namn, tom för en sida. */
	handelse: string;
	/** 1 om raden är en ingång utifrån, alltså början på ett besök. */
	ingang: 0 | 1;
	/** 1 om anropet ser ut som en bot (`botanrop`). */
	bot: 0 | 1;
}

/**
 * Raden som datapunkt. Ordningen är formatet: ändra den aldrig utan att höja `FORMAT` och panelens frågor.
 *
 * | fält    | innehåll  |
 * | ------- | --------- |
 * | index1  | sajt      |
 * | blob1   | sajt      |
 * | blob2   | typ       |
 * | blob3   | sökväg    |
 * | blob4   | land      |
 * | blob5   | källa     |
 * | blob6   | enhet     |
 * | blob7   | händelse  |
 * | blob8   | signal    |
 * | double1 | 1 (antal) |
 * | double2 | ingång    |
 * | double3 | bot       |
 * | double4 | format    |
 */
export function datapunkt(rad: Rad): { indexes: string[]; blobs: string[]; doubles: number[] } {
	return {
		indexes: [rad.sajt],
		blobs: [rad.sajt, rad.typ, rad.sokvag, rad.land, rad.kalla, rad.enhet, rad.handelse, rad.signal],
		doubles: [1, rad.ingang, rad.bot, FORMAT]
	};
}

/** Längsta sökväg som sparas. Längre sökvägar kortas. */
const MAX_SOKVAG = 200;

/**
 * Där frågedelen eller fragmentet börjar. Också när tecknet är kodat (`%3F`, `%23`), en eller flera gånger (`%253F`):
 * ett mejlprogram kan koda om en länk, och då får det som står efter inte sparas som en del av sökvägen.
 */
const FRAGEDEL = /[?#]|%(?:25)*(?:3f|23)/i;

/** Sökvägen utan frågedel och fragment, kortad och utan avslutande snedstreck. Ogiltigt blir `null`. */
export function rensaSokvag(sokvag: string): string | null {
	if (typeof sokvag !== 'string' || !sokvag.startsWith('/') || sokvag.startsWith('//')) return null;
	let s = sokvag.split(FRAGEDEL, 1)[0];
	try {
		s = decodeURIComponent(s);
	} catch {
		// Behåll den kodade formen.
	}
	// Inga styrtecken i datasetet.
	s = s.replace(/[\u0000-\u001f\u007f]/g, '');
	if (s.length > 1) s = s.replace(/\/+$/, '');
	return s.slice(0, MAX_SOKVAG) || '/';
}

/**
 * Kända botar och verktyg. En enkel lista räcker: den fångar de som säger vad de är.
 * Antagande: `request.cf` har ingen botpoäng på alla planer, så vi läser inte den.
 */
const BOT =
	/bot\b|bot\/|crawl|spider|slurp|archiver|scrap|fetch|preview|monitor|uptime|pingdom|lighthouse|pagespeed|headless|phantom|puppeteer|playwright|selenium|curl\/|wget|python|httpx|aiohttp|go-http|java\/|okhttp|axios|node-fetch|undici|libwww|feed|rss|validator|facebookexternalhit|whatsapp|telegram|discord|slack|embedly|quora|pinterest|bingpreview|yandex|baidu|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|gptbot|chatgpt|claude|anthropic|perplexity|ccbot|cohere|amazonbot|applebot|google-inspectiontool|googleother/i;

/** True om user agent saknas eller ser ut som en bot. */
export function arBot(ua: string | null): boolean {
	if (!ua || ua.length < 20) return true;
	return BOT.test(ua);
}

/**
 * True om user agent säger sig vara en webbläsare som alltid skickar `Sec-Fetch-*` över https:
 * Chrome och Edge från 80, Firefox från 90 och Safari från 16.4. Okända webbläsare ger `false`.
 */
function skickarSecFetch(ua: string): boolean {
	const chrome = ua.match(/\bChrome\/(\d+)/);
	if (chrome) return Number(chrome[1]) >= 80;
	const firefox = ua.match(/\bFirefox\/(\d+)/);
	if (firefox) return Number(firefox[1]) >= 90;
	const safari = ua.match(/\bVersion\/(\d+)\.(\d+).*\bSafari\//);
	if (safari) return Number(safari[1]) > 16 || (Number(safari[1]) === 16 && Number(safari[2]) >= 4);
	return false;
}

/**
 * Nät (AS-nummer) där det står servrar, inte människor. Numret läses ur `request.cf.asn` och sparas aldrig.
 *
 * Med flit inte med, för där finns också människor: Cloudflare, Akamai och Fastly (iCloud Privat reläservice, WARP),
 * Googles eget nät 15169 (VPN i Pixel-telefoner) och nät som mest används av VPN-tjänster.
 */
const DATORHALLAR = new Set([
	16509, 14618, // Amazon
	396982, // Google Cloud
	8075, // Microsoft Azure
	31898, // Oracle Cloud
	14061, // DigitalOcean
	63949, // Linode
	20473, // Vultr
	16276, // OVH
	24940, 213230, 212317, // Hetzner
	51167, 40021, 141995, // Contabo
	60781, 28753, 30633, // Leaseweb
	12876, // Scaleway
	45102, 37963, // Alibaba Cloud
	132203, 45090, // Tencent Cloud
	136907, 55990, // Huawei Cloud
	32934, // Meta
	396986, 138699 // ByteDance
]);

/**
 * True om anropet ser ut att komma från en bot. Tre tecken, och ett räcker:
 *
 * 1. User agent säger det själv (`arBot`).
 * 2. User agent säger sig vara en ny webbläsare, men inget `Sec-Fetch-*` följer med. Gäller bara https, för
 *    webbläsare skickar inte huvudena över http.
 * 3. Anropet kommer från en datorhall.
 */
export function botanrop(request: Request): boolean {
	const ua = request.headers.get('user-agent');
	if (!ua || arBot(ua)) return true;
	const secFetch = ['sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest'].some((h) => request.headers.has(h));
	if (!secFetch && request.url.startsWith('https:') && skickarSecFetch(ua)) return true;
	const asn = (request as Request & { cf?: { asn?: unknown } }).cf?.asn;
	return typeof asn === 'number' && DATORHALLAR.has(asn);
}

/**
 * Grov enhetstyp ur user agent och `Sec-CH-UA-Mobile`. Strängen sparas inte.
 * iPad med iPadOS säger sig vara en Mac och räknas därför som dator.
 */
export function enhet(ua: string | null, mobilTips: string | null): Enhet {
	if (mobilTips === '?1') return 'mobil';
	if (!ua) return 'okand';
	if (/iPad|Tablet|Silk|Kindle|PlayBook|Android(?!.*Mobi)/i.test(ua)) return 'surfplatta';
	if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return 'mobil';
	if (/Windows|Macintosh|X11|Linux|CrOS/i.test(ua)) return 'dator';
	return 'okand';
}

/** Domänen utan `www.`, eller `null`. */
function doman(url: string | null): string | null {
	if (!url) return null;
	try {
		return new URL(url).hostname.replace(/^www\./, '').toLowerCase() || null;
	} catch {
		return null;
	}
}

/** True om värdnamnet är en IP-adress. `URL` skriver alltid IPv4 med fyra tal och IPv6 inom hakparenteser. */
const arIp = (vard: string): boolean => vard.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(vard);

/**
 * Är sidladdningen en ingång utifrån, och i så fall varifrån?
 *
 * `Sec-Fetch-Site` avgör när den finns: `none` är en adress som skrevs in eller ett bokmärke, `cross-site` och
 * `same-site` en länk från en annan sajt (`same-site` är en annan underdomän). Annars jämförs referensen med sajtens domän.
 * En IP-adress sparas aldrig som källa. En sådan ingång blir `direkt`.
 */
export function ingang(request: Request): { ingang: 0 | 1; kalla: string } {
	const egen = doman(request.url);
	const ref = doman(request.headers.get('referer'));
	const plats = request.headers.get('sec-fetch-site');
	const utifran = plats ? plats !== 'same-origin' : ref !== egen;
	if (!utifran) return { ingang: 0, kalla: '' };
	if (!ref || ref === egen || arIp(ref)) return { ingang: 1, kalla: 'direkt' };
	return { ingang: 1, kalla: ref };
}

/** Landskoden ur `request.cf.country`. Den finns bara på Cloudflare. */
function land(request: Request): string {
	const cf = (request as Request & { cf?: { country?: unknown } }).cf;
	return typeof cf?.country === 'string' && /^[A-Z0-9]{2}$/.test(cf.country) ? cf.country : 'XX';
}

/** Det som är lika för alla rader från samma anrop: land, enhet och bot. */
function grund(request: Request): Pick<Rad, 'land' | 'enhet' | 'bot'> {
	const ua = request.headers.get('user-agent');
	return { land: land(request), enhet: enhet(ua, request.headers.get('sec-ch-ua-mobile')), bot: botanrop(request) ? 1 : 0 };
}

/** Förhandsladdningar (prefetch, prerender) är inga visningar. */
function forhand(request: Request): boolean {
	const syfte = `${request.headers.get('sec-purpose') ?? ''} ${request.headers.get('purpose') ?? ''}`;
	return /prefetch|prerender/i.test(syfte);
}

/**
 * True om svaret är en HTML-sida som visas. 304 betyder att webbläsaren visar sin sparade kopia. Ett sådant svar får
 * sakna `Content-Type`, och då avgör adressen: en filändelse som inte är `.html` är ingen sida.
 */
function arSida(svar: Response, sokvag: string): boolean {
	if (svar.status !== 200 && svar.status !== 304) return false;
	const typ = svar.headers.get('content-type');
	if (typ || svar.status === 200) return (typ ?? '').includes('text/html');
	return !/\.(?!html?$)[a-z0-9]{1,8}$/i.test(sokvag);
}

/**
 * Raden för ett svar på en sidladdning, eller `null` om svaret inte är en HTML-sida som en människa bad om.
 * Räknas bara: GET, `Sec-Fetch-Dest: document` (eller inget sådant huvud och `Accept: text/html`), status 200
 * med `Content-Type: text/html`, eller status 304 (`arSida`). En service worker som hämtar sidan för att cacha den räknas alltså inte.
 */
export function sidrad(request: Request, svar: Response, sajt: string): Rad | null {
	const { pathname } = new URL(request.url);
	if (request.method !== 'GET' || !arSida(svar, pathname)) return null;
	const mal = request.headers.get('sec-fetch-dest');
	if (mal ? mal !== 'document' : !(request.headers.get('accept') ?? '').includes('text/html')) return null;
	if (forhand(request)) return null;
	const sokvag = rensaSokvag(pathname);
	if (!sokvag) return null;
	return { sajt, typ: 'sida', signal: 'server', sokvag, handelse: '', ...ingang(request), ...grund(request) };
}

/** Skriver raden. Statistiken får aldrig fälla sajten, så fel sväljs. */
export function skriv(dataset: Dataset | undefined, rad: Rad | null): void {
	if (!dataset || !rad) return;
	try {
		dataset.writeDataPoint(datapunkt(rad));
	} catch {
		// Hellre en rad för lite än en sida som inte visas.
	}
}

/** Räknar svaret om det är en sida. Anropas efter att svaret är klart, till exempel i en Worker eller `handle`. */
export function raknaSida(dataset: Dataset | undefined, request: Request, svar: Response, sajt: string): void {
	try {
		skriv(dataset, sidrad(request, svar, sajt));
	} catch {
		// Som ovan.
	}
}

/** Sökvägarna för signalerna från sidan. Orden analytics, track och collect undviks med flit. */
export const SIGNALER = { sida: '/api/sida', handelse: '/api/handelse' } as const;

/** Största signal som läses. En signal är en sökväg eller ett händelsenamn. */
const MAX_KROPP = 512;

/**
 * Tar emot en signal från sidan: `POST /api/sida` med `{ "s": "/skog", "f": 1 }` (f = första sidan i den här
 * sidladdningen) eller `POST /api/handelse` med `{ "h": "klart-vax" }`. Bara händelser i `handelser` räknas.
 *
 * Svarar `null` om adressen inte är en signal, så att anroparen kan gå vidare. Annars 204, också när signalen
 * inte räknades: sidan har ingen nytta av att veta varför.
 */
export async function taEmot(
	dataset: Dataset | undefined,
	request: Request,
	sajt: string,
	handelser: readonly string[]
): Promise<Response | null> {
	const { pathname } = new URL(request.url);
	if (pathname !== SIGNALER.sida && pathname !== SIGNALER.handelse) return null;
	if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
	try {
		const rad = signalrad(request, await lasKropp(request), sajt, handelser, pathname === SIGNALER.sida ? 'sida' : 'handelse');
		skriv(dataset, rad);
	} catch {
		// Som i skriv.
	}
	return new Response(null, { status: 204 });
}

async function lasKropp(request: Request): Promise<unknown> {
	const text = await request.text();
	if (text.length > MAX_KROPP) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/**
 * Raden för en händelse som servern själv har sett, till exempel dagens första anrop från en inloggad. Till skillnad från
 * `signalrad` spelar det ingen roll varifrån anropet kom: återkomsten från en inloggning hos Google är `cross-site`.
 */
export function handelserad(request: Request, sajt: string, namn: string): Rad {
	return { sajt, typ: 'handelse', signal: 'klient', sokvag: '', handelse: namn, ingang: 0, kalla: '', ...grund(request) };
}

/** Raden för en signal, eller `null` om den inte ska räknas. Ren funktion, så att den går att testa. */
export function signalrad(request: Request, kropp: unknown, sajt: string, handelser: readonly string[], typ: Typ): Rad | null {
	// Bara från sajten själv. En annan sajt kan inte fylla på räknaren.
	const ursprung = request.headers.get('origin');
	if (ursprung && ursprung !== new URL(request.url).origin) return null;
	if (request.headers.get('sec-fetch-site') === 'cross-site') return null;
	if (!kropp || typeof kropp !== 'object') return null;
	const k = kropp as Record<string, unknown>;
	if (typ === 'sida') {
		const sokvag = typeof k.s === 'string' ? rensaSokvag(k.s) : null;
		if (!sokvag) return null;
		const forsta = k.f === 1 ? 1 : 0;
		return { sajt, typ, signal: 'klient', sokvag, handelse: '', ingang: forsta, kalla: forsta ? 'app' : '', ...grund(request) };
	}
	const namn = typeof k.h === 'string' ? k.h : '';
	if (!handelser.includes(namn)) return null;
	return handelserad(request, sajt, namn);
}
