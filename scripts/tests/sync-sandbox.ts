import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../..", import.meta.url));
export const tsx = path.join(root, "node_modules/tsx/dist/loader.mjs");

/** Ett ämne som ska skrivas lokalt eller skickas av låtsas-API:t. */
export const subject = (code: string, modifiedDate = "2026-09-01", fields: { name?: string; purpose?: string } = {}) => ({
  code,
  name: `Ämne ${code}`,
  modifiedDate,
  purpose: "Ett syfte för undervisningen i ämnet.",
  courses: [{ code: `${code}1000X`, name: "Nivå 1", centralContent: { text: "Ett centralt innehåll för undervisningen." } }],
  ...fields,
});

export type Subject = ReturnType<typeof subject> & { knowledgeRequirements?: Array<{ gradeStep: string; text: string }> };

/** Svaret på en ämneslista. Fält i `extra` skriver över de vanliga. */
export const list = (subjects: Subject[], extra: Record<string, unknown> = {}) => ({
  apiVersion: "test",
  apiReleased: "2026-10-01",
  apiStatus: "active",
  totalElements: subjects.length,
  subjects: subjects.map(({ code, modifiedDate }) => ({ code, modifiedDate })),
  ...extra,
});

/** Svaren från låtsas-API:t. En text skickas som en HTML-sida, och ett ämne som saknas i `subjects` ger fel. */
export type MockApi = { gy11: unknown; gy25: unknown; subjects: Record<string, Subject> };

export const mockApi = (gy11: Subject[], gy25: Subject[]): MockApi => ({
  gy11: list(gy11),
  gy25: list(gy25),
  subjects: Object.fromEntries([...gy11, ...gy25].map((item) => [item.code, item])),
});

const MOCK_FETCH = `
  import {readFileSync} from 'node:fs';
  const api=JSON.parse(readFileSync('mock-api.json','utf8'));
  globalThis.fetch=async input=>{
    const url=new URL(input);
    let data;
    if(url.pathname==='/syllabus/v1/subjects') {
      data=url.searchParams.get('typeOfSyllabus')==='GRADE_SUBJECT_SYLLABUS'?api.gy25:api.gy11;
    } else {
      const found=api.subjects[url.pathname.split('/').pop()];
      if(!found) throw new Error('Unexpected mock request: '+url);
      data={subject:found};
    }
    if(typeof data==='string') return new Response(data,{headers:{'content-type':'text/html'}});
    return Response.json(data);
  };
`;

/** En tillfällig katalog där synken och analysen körs mot låtsas-API:t. Avsluta med `cleanup()`. */
export function createSandbox(local: { gy11: Subject[]; gy25: Subject[] }) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "gy25-sync-"));
  const run = (command: string, args: string[]) => execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const writeJson = (relative: string, value: unknown) => {
    const filePath = path.join(cwd, relative);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(value));
  };
  const read = (relative: string) => JSON.parse(readFileSync(path.join(cwd, relative), "utf8"));
  const mockPath = path.join(cwd, "mock-api.mjs");
  writeFileSync(mockPath, MOCK_FETCH);
  for (const version of ["gy11", "gy25"] as const) {
    for (const item of local[version]) writeJson(`src/content/${version}-subjects/${item.code}.json`, item);
  }

  return {
    cwd,
    run,
    writeJson,
    read,
    /** Analysen jämför med HEAD, så den behöver en commit att utgå från. */
    commit: (message: string) => {
      run("git", ["init", "--quiet"]);
      run("git", ["add", "."]);
      run("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", message]);
    },
    sync: (api: MockApi, args: string[] = []) => {
      writeJson("mock-api.json", api);
      return spawnSync(process.execPath, ["--import", tsx, "--import", mockPath, path.join(root, "scripts/fetch-skolverket-data.ts"), ...args], { cwd, encoding: "utf8" });
    },
    analyze: () => run(process.execPath, ["--import", tsx, path.join(root, "scripts/analyze-curriculum-changes.ts"), "report"]),
    cleanup: () => rmSync(cwd, { recursive: true, force: true }),
  };
}
