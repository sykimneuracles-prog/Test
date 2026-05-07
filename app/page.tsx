"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  ExternalLink,
  Play,
  RotateCcw,
  Search,
  X
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

type SpeciesInfo = {
  key: string;
  label: string;
  scientificName: string;
  ensemblId: string;
  commonName?: string;
  division?: string;
  assembly?: string;
  release?: string | number;
  taxonId?: string | number;
  aliases?: string[];
};

type SequenceRecord = SpeciesInfo & {
  fastaId: string;
  sequence: string;
  length: number;
  homologyType?: string;
  percentIdentity?: number;
  selectionReason?: string;
  targetGeneId?: string;
  targetProteinId?: string;
};

type IdentityRecord = {
  species: string;
  identity: number;
  comparedResidues: number;
  matches: number;
};

type GeneSuggestion = {
  geneId: string;
  symbol: string;
  description?: string;
  biotype?: string;
  matchedBy: "symbol" | "ensembl_id" | "description";
};

type CatalogResponse = {
  species: SpeciesInfo[];
  error?: string;
};

type SubmitResponse = {
  gene: string;
  submittedQuery?: string;
  geneId?: string;
  matchedBy?: string;
  elapsedSeconds: number;
  ensemblUrl: string;
  ensemblUrls?: string[];
  clustalJobId: string;
  records: SequenceRecord[];
  missing: string[];
  fasta: string;
  error?: string;
};

type StatusResponse = {
  status: "PENDING" | "RUNNING" | "FINISHED" | "ERROR" | "FAILURE" | "NOT_FOUND";
  clustalJobId: string;
  alignment?: string;
  identity?: IdentityRecord[];
  error?: string;
};

type MsaResult = SubmitResponse & {
  alignment?: string;
  identity?: IdentityRecord[];
};

type Phase = "idle" | "submitting" | "queued" | "running" | "finished";

type AlignmentRow = {
  id: string;
  label: string;
  sequence: string;
};

type AlignmentBlock = {
  index: number;
  rows: Array<AlignmentRow & { chunk: string; start: number; end: number }>;
  consensus: string;
};

const BASE_SPECIES: SpeciesInfo[] = [
  {
    key: "human",
    label: "Human",
    scientificName: "Homo sapiens",
    ensemblId: "homo_sapiens",
    commonName: "human",
    division: "EnsemblVertebrates"
  },
  {
    key: "mouse",
    label: "Mouse",
    scientificName: "Mus musculus",
    ensemblId: "mus_musculus",
    commonName: "mouse",
    division: "EnsemblVertebrates"
  },
  {
    key: "chicken",
    label: "Chicken",
    scientificName: "Gallus gallus",
    ensemblId: "gallus_gallus",
    commonName: "chicken",
    division: "EnsemblVertebrates"
  },
  {
    key: "anole_lizard",
    label: "Anole lizard",
    scientificName: "Anolis carolinensis",
    ensemblId: "anolis_carolinensis",
    commonName: "anole lizard",
    division: "EnsemblVertebrates"
  },
  {
    key: "xenopus_tropicalis",
    label: "Xenopus tropicalis",
    scientificName: "Xenopus tropicalis",
    ensemblId: "xenopus_tropicalis",
    commonName: "xenopus tropicalis",
    division: "EnsemblVertebrates"
  },
  {
    key: "coelacanth",
    label: "Coelacanth",
    scientificName: "Latimeria chalumnae",
    ensemblId: "latimeria_chalumnae",
    commonName: "coelacanth",
    division: "EnsemblVertebrates"
  }
];

const DEFAULT_TARGET_IDS = BASE_SPECIES.filter((species) => species.ensemblId !== "homo_sapiens").map(
  (species) => species.ensemblId
);
const MAX_SELECTED_SPECIES = 80;
const ALIGNMENT_BLOCK_SIZES = [60, 90, 120];

function fallbackSpecies(ensemblId: string): SpeciesInfo {
  const label = ensemblId
    .split("_")
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");

  return {
    key: ensemblId,
    label,
    scientificName: label,
    ensemblId
  };
}

function speciesDisplayName(species: Pick<SpeciesInfo, "label" | "scientificName" | "ensemblId">) {
  return species.scientificName || species.label || species.ensemblId;
}

function speciesDetailName(species: SpeciesInfo) {
  const display = speciesDisplayName(species).toLowerCase();
  const common = species.commonName?.trim();
  if (common && common.toLowerCase() !== display) return common;
  return species.ensemblId;
}

function compactDescription(value: string | undefined) {
  return value?.replace(/\s*\[Source:.+?\]\s*$/, "").trim();
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function speciesMatches(species: SpeciesInfo, query: string) {
  const haystack = [
    species.label,
    species.scientificName,
    species.ensemblId,
    species.commonName,
    species.division,
    species.assembly,
    ...(species.aliases ?? [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(query.toLowerCase());
}

function speciesSearchScore(species: SpeciesInfo, query: string) {
  const q = query.toLowerCase();
  const label = species.label.toLowerCase();
  const scientificName = species.scientificName.toLowerCase();
  const commonName = species.commonName?.toLowerCase() ?? "";
  const ensemblId = species.ensemblId.toLowerCase();
  const vertebrateBoost = species.division === "EnsemblVertebrates" ? 0 : 30;

  if (label === q || commonName === q || scientificName === q || ensemblId === q) return vertebrateBoost;
  if (label.startsWith(q) || commonName.startsWith(q)) return vertebrateBoost + 1;
  if (scientificName.startsWith(q)) return vertebrateBoost + 2;
  if (ensemblId.startsWith(q)) return vertebrateBoost + 3;
  if (label.includes(q) || commonName.includes(q)) return vertebrateBoost + 10;
  if (scientificName.includes(q)) return vertebrateBoost + 11;
  if (ensemblId.includes(q)) return vertebrateBoost + 12;
  return vertebrateBoost + 50;
}

function parseClustalRows(alignment: string | undefined, records: SequenceRecord[]): AlignmentRow[] {
  if (!alignment) return [];

  const sequenceMap = new Map<string, string[]>();
  for (const rawLine of alignment.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith("CLUSTAL") || rawLine.startsWith(" ")) continue;
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const [id, chunk] = parts;
    if (!/[A-Za-z-]/.test(chunk)) continue;
    sequenceMap.set(id, [...(sequenceMap.get(id) ?? []), chunk]);
  }

  const recordMap = new Map(records.map((record) => [record.fastaId, record]));
  const orderedIds = [
    ...records.map((record) => record.fastaId).filter((id) => sequenceMap.has(id)),
    ...[...sequenceMap.keys()].filter((id) => !recordMap.has(id))
  ];

  return orderedIds.map((id) => {
    const record = recordMap.get(id);
    return {
      id,
      label: record ? speciesDisplayName(record) : id,
      sequence: sequenceMap.get(id)?.join("") ?? ""
    };
  });
}

function consensusFor(rows: AlignmentRow[], start: number, size: number) {
  const chars: string[] = [];
  for (let i = 0; i < size; i += 1) {
    const residues = rows.map((row) => row.sequence[start + i] ?? "-");
    const noGaps = residues.every((residue) => residue !== "-");
    const unique = new Set(residues);
    chars.push(noGaps && unique.size === 1 ? "*" : " ");
  }
  return chars.join("");
}

function buildAlignmentBlocks(rows: AlignmentRow[], size: number): AlignmentBlock[] {
  const length = Math.max(0, ...rows.map((row) => row.sequence.length));
  const counts = new Map(rows.map((row) => [row.id, 0]));
  const blocks: AlignmentBlock[] = [];

  for (let start = 0; start < length; start += size) {
    const blockRows = rows.map((row) => {
      const chunk = row.sequence.slice(start, start + size);
      const residueCount = (chunk.match(/[A-Za-z]/g) ?? []).length;
      const previous = counts.get(row.id) ?? 0;
      const next = previous + residueCount;
      counts.set(row.id, next);
      return {
        ...row,
        chunk,
        start: residueCount > 0 ? previous + 1 : previous,
        end: next
      };
    });

    blocks.push({
      index: blocks.length + 1,
      rows: blockRows,
      consensus: consensusFor(rows, start, size)
    });
  }

  return blocks;
}

export default function Home() {
  const [gene, setGene] = useState("TP53");
  const [geneSuggestions, setGeneSuggestions] = useState<GeneSuggestion[]>([]);
  const [geneSuggestLoading, setGeneSuggestLoading] = useState(false);
  const [geneSearchOpen, setGeneSearchOpen] = useState(false);
  const [email, setEmail] = useState("anonymous@example.com");
  const [speciesSearch, setSpeciesSearch] = useState("");
  const [speciesCatalog, setSpeciesCatalog] = useState<SpeciesInfo[]>([]);
  const [selectedSpecies, setSelectedSpecies] = useState<SpeciesInfo[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [alignmentBlockSize, setAlignmentBlockSize] = useState(90);
  const [result, setResult] = useState<MsaResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [remoteStatus, setRemoteStatus] = useState<string>("READY");
  const runTokenRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    async function loadSpecies() {
      setCatalogLoading(true);
      setCatalogError(null);

      try {
        const response = await fetch("/api/species?division=all");
        const data = (await response.json()) as CatalogResponse;
        if (!response.ok) throw new Error(data.error || "Failed to load Ensembl species.");
        if (cancelled) return;

        const byId = new Map(data.species.map((species) => [species.ensemblId, species]));
        setSpeciesCatalog(data.species);
        setSelectedSpecies((current) => {
          if (current.length) return current;
          return DEFAULT_TARGET_IDS.map((id) => {
            const base = BASE_SPECIES.find((species) => species.ensemblId === id);
            return byId.get(id) ?? base ?? fallbackSpecies(id);
          });
        });
      } catch (err) {
        if (!cancelled) setCatalogError(err instanceof Error ? err.message : "Unknown species catalog error");
      } finally {
        if (!cancelled) setCatalogLoading(false);
      }
    }

    loadSpecies();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const query = gene.trim();
    if (!geneSearchOpen || !query) {
      return;
    }

    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setGeneSuggestLoading(true);
        const response = await fetch(`/api/search?query=${encodeURIComponent(query)}&limit=12`, {
          signal: controller.signal
        });
        const data = (await response.json()) as { suggestions?: GeneSuggestion[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Failed to search Ensembl genes.");
        setGeneSuggestions(data.suggestions ?? []);
      } catch {
        if (!controller.signal.aborted) setGeneSuggestions([]);
      } finally {
        if (!controller.signal.aborted) setGeneSuggestLoading(false);
      }
    }, 220);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [gene, geneSearchOpen]);

  const selectedIds = useMemo(() => new Set(selectedSpecies.map((species) => species.ensemblId)), [selectedSpecies]);
  const selectableCatalog = useMemo(
    () => speciesCatalog.filter((species) => species.ensemblId !== "homo_sapiens"),
    [speciesCatalog]
  );
  const filteredSpecies = useMemo(() => {
    const query = speciesSearch.trim();
    if (query.length < 2) return [];

    const selected = new Set(selectedSpecies.map((species) => species.ensemblId));
    const base = new Set(BASE_SPECIES.map((species) => species.ensemblId));
    return selectableCatalog
      .filter((species) => !selected.has(species.ensemblId))
      .filter((species) => !base.has(species.ensemblId))
      .filter((species) => speciesMatches(species, query))
      .sort(
        (a, b) =>
          speciesSearchScore(a, query) - speciesSearchScore(b, query) ||
          speciesDisplayName(a).localeCompare(speciesDisplayName(b))
      )
      .slice(0, 12);
  }, [selectableCatalog, selectedSpecies, speciesSearch]);

  const canRun =
    gene.trim().length > 0 &&
    selectedSpecies.length > 0 &&
    selectedSpecies.length <= MAX_SELECTED_SPECIES &&
    phase !== "submitting" &&
    phase !== "queued" &&
    phase !== "running";
  const isWorking = phase === "submitting" || phase === "queued" || phase === "running";
  const recordByFastaId = useMemo(
    () => new Map(result?.records.map((record) => [record.fastaId, record]) ?? []),
    [result?.records]
  );
  const alignmentRows = useMemo(() => parseClustalRows(result?.alignment, result?.records ?? []), [result?.alignment, result?.records]);
  const alignmentBlocks = useMemo(
    () => buildAlignmentBlocks(alignmentRows, alignmentBlockSize),
    [alignmentBlockSize, alignmentRows]
  );
  const addedSpecies = useMemo(
    () => selectedSpecies.filter((species) => !DEFAULT_TARGET_IDS.includes(species.ensemblId)),
    [selectedSpecies]
  );

  function toggleSpecies(species: SpeciesInfo) {
    if (species.ensemblId === "homo_sapiens") return;

    setSelectedSpecies((current) => {
      if (current.some((item) => item.ensemblId === species.ensemblId)) {
        return current.filter((item) => item.ensemblId !== species.ensemblId);
      }
      if (current.length >= MAX_SELECTED_SPECIES) return current;
      return [...current, species];
    });
  }

  function selectDefaults() {
    const byId = new Map(speciesCatalog.map((species) => [species.ensemblId, species]));
    setSelectedSpecies(
      DEFAULT_TARGET_IDS.map((id) => {
        const base = BASE_SPECIES.find((species) => species.ensemblId === id);
        return byId.get(id) ?? base ?? fallbackSpecies(id);
      })
    );
  }

  function clearAddedSpecies() {
    setSelectedSpecies((current) => current.filter((species) => DEFAULT_TARGET_IDS.includes(species.ensemblId)));
  }

  function chooseGeneSuggestion(suggestion: GeneSuggestion) {
    setGene(suggestion.symbol || suggestion.geneId);
    setGeneSearchOpen(false);
  }

  function resetRun() {
    runTokenRef.current += 1;
    setPhase("idle");
    setRemoteStatus("READY");
    setError(null);
    setResult(null);
  }

  async function pollJob(jobId: string, token: number) {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (runTokenRef.current !== token) return;

      await delay(3_000);
      const response = await fetch(`/api/msa/status/${encodeURIComponent(jobId)}`);
      const data = (await response.json()) as StatusResponse;
      if (!response.ok) throw new Error(data.error || "Clustal Omega status check failed.");

      setRemoteStatus(data.status);
      if (data.status === "FINISHED") {
        setResult((current) =>
          current
            ? {
                ...current,
                alignment: data.alignment,
                identity: data.identity ?? []
              }
            : current
        );
        setPhase("finished");
        return;
      }

      if (["ERROR", "FAILURE", "NOT_FOUND"].includes(data.status)) {
        throw new Error(`Clustal Omega job failed. status=${data.status}, job=${jobId}`);
      }

      setPhase(data.status === "RUNNING" ? "running" : "queued");
    }

    throw new Error(`Clustal Omega polling timed out. job=${jobId}`);
  }

  async function runMsa() {
    const token = runTokenRef.current + 1;
    runTokenRef.current = token;
    setPhase("submitting");
    setRemoteStatus("SUBMITTING");
    setError(null);
    setResult(null);
    setGeneSearchOpen(false);

    try {
      const response = await fetch("/api/msa/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gene, email, species: selectedSpecies })
      });
      const data = (await response.json()) as SubmitResponse;
      if (!response.ok) throw new Error(data.error || "MSA request failed.");

      if (runTokenRef.current !== token) return;
      setResult(data);
      setPhase("queued");
      setRemoteStatus("PENDING");
      await pollJob(data.clustalJobId, token);
    } catch (err) {
      if (runTokenRef.current !== token) return;
      setError(err instanceof Error ? err.message : "Unknown error");
      setPhase("idle");
      setRemoteStatus("ERROR");
    }
  }

  function identityLabel(row: IdentityRecord) {
    const record = recordByFastaId.get(row.species);
    return record ? speciesDisplayName(record) : row.species;
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Ensembl / EMBL-EBI</p>
          <h1>Cross-species protein MSA</h1>
        </div>
        <div className={`status-pill ${phase}`}>
          {phase === "finished" ? <CheckCircle2 size={16} /> : isWorking ? <Clock3 size={16} /> : <Play size={16} />}
          <span>{remoteStatus}</span>
        </div>
      </header>

      <section className="tool-panel">
        <div className="field-grid">
          <div className="query-field">
            <label htmlFor="gene-query">Human gene / protein / ID</label>
            <span className="query-input-shell">
              <Search size={16} />
              <input
                id="gene-query"
                value={gene}
                onChange={(event) => {
                  const nextGene = event.target.value;
                  setGene(nextGene);
                  setGeneSearchOpen(true);
                  if (!nextGene.trim()) {
                    setGeneSuggestions([]);
                    setGeneSuggestLoading(false);
                  } else {
                    setGeneSuggestLoading(true);
                  }
                }}
                onFocus={() => setGeneSearchOpen(true)}
                placeholder="TP53, tumor protein p53, ENSG..., ENST..., ENSP..."
              />
            </span>
            {geneSearchOpen && gene.trim().length > 0 && (
              <div className="gene-suggestions">
                {geneSuggestLoading ? (
                  <div className="species-placeholder compact">Searching Ensembl...</div>
                ) : geneSuggestions.length ? (
                  geneSuggestions.map((suggestion) => (
                    <button
                      type="button"
                      key={suggestion.geneId}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => chooseGeneSuggestion(suggestion)}
                    >
                      <strong>{suggestion.symbol}</strong>
                      <span>{suggestion.geneId}</span>
                      {suggestion.description && <small>{compactDescription(suggestion.description)}</small>}
                    </button>
                  ))
                ) : (
                  <div className="species-placeholder compact">No matching human gene</div>
                )}
              </div>
            )}
          </div>
          <label>
            EBI email
            <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="your@email.com" />
          </label>
        </div>

        <div className="base-species">
          {BASE_SPECIES.map((species) => {
            const isHuman = species.ensemblId === "homo_sapiens";
            const selected = isHuman || selectedIds.has(species.ensemblId);
            return (
              <label className={isHuman ? "base-species-row reference" : "base-species-row"} key={species.ensemblId}>
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={isHuman}
                  onChange={() => toggleSpecies(species)}
                />
                <span>{speciesDisplayName(species)}</span>
                <em>{speciesDetailName(species)}</em>
              </label>
            );
          })}
        </div>

        <div className="selector-actions">
          <button type="button" onClick={selectDefaults}>
            <span>Default</span>
          </button>
          <button type="button" onClick={clearAddedSpecies}>
            <X size={16} />
            <span>Clear Added</span>
          </button>
          <span>{selectedSpecies.length} target species</span>
        </div>

        <label className="search-field">
          Add another species
          <span>
            <Search size={16} />
            <input
              value={speciesSearch}
              onChange={(event) => setSpeciesSearch(event.target.value)}
              placeholder="Search by common name, scientific name, or Ensembl species ID"
            />
          </span>
        </label>

        {catalogError && (
          <div className="message error">
            <AlertTriangle size={18} />
            <span>{catalogError}</span>
          </div>
        )}

        {addedSpecies.length > 0 && (
          <div className="selected-strip">
            {addedSpecies.map((species) => (
              <button key={species.ensemblId} type="button" onClick={() => toggleSpecies(species)}>
                {speciesDisplayName(species)}
                <X size={14} />
              </button>
            ))}
          </div>
        )}

        {catalogLoading && <div className="species-placeholder">Loading Ensembl species...</div>}
        {!catalogLoading && speciesSearch.trim().length >= 2 && (
          <div className="suggestions">
            {filteredSpecies.length ? (
              filteredSpecies.map((species) => (
                <button type="button" key={species.ensemblId} onClick={() => toggleSpecies(species)}>
                  <strong>{speciesDisplayName(species)}</strong>
                  <span>{speciesDetailName(species)}</span>
                </button>
              ))
            ) : (
              <div className="species-placeholder">No matching species</div>
            )}
          </div>
        )}

        <div className="action-row">
          <button className="primary-button" disabled={!canRun} onClick={runMsa}>
            <Play size={17} />
            <span>{isWorking ? "Running" : "Run MSA"}</span>
          </button>
          <button className="secondary-button" onClick={resetRun}>
            <RotateCcw size={17} />
            <span>Reset</span>
          </button>
        </div>
      </section>

      <section className="result-panel">
        <div className="result-toolbar">
          <div>
            <p className="eyebrow">Result</p>
            <h2>{result ? result.gene : "No run"}</h2>
            {result?.submittedQuery && result.submittedQuery !== result.gene && (
              <p className="resolved-query">Input resolved as {result.gene}</p>
            )}
          </div>
          <div className="download-row">
            <button disabled={!result?.fasta} onClick={() => result && downloadText(`${result.gene}_input.fasta`, result.fasta)}>
              <Download size={16} />
              <span>FASTA</span>
            </button>
            <button
              disabled={!result?.alignment}
              onClick={() => result?.alignment && downloadText(`${result.gene}_msa.aln`, result.alignment)}
            >
              <Download size={16} />
              <span>ALN</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="message error">
            <AlertTriangle size={18} />
            <span>{error}</span>
          </div>
        )}

        {result?.missing && result.missing.length > 0 && (
          <div className="message warning">
            <AlertTriangle size={18} />
            <span>{result.missing.join(", ")}</span>
          </div>
        )}

        {result && (
          <div className="meta-grid">
            <a href={result.ensemblUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={15} />
              <span>Ensembl query</span>
            </a>
            <a
              href={`https://www.ebi.ac.uk/Tools/services/web/toolresult.ebi?jobId=${result.clustalJobId}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={15} />
              <span>Clustal job</span>
            </a>
            {result.geneId && <span>{result.geneId}</span>}
            <span>{result.records.length} sequences</span>
          </div>
        )}

        {alignmentBlocks.length > 0 && (
          <div className="alignment-viewer">
            <div className="alignment-toolbar">
              <h3>Alignment Viewer</h3>
              <label>
                Block width
                <select value={alignmentBlockSize} onChange={(event) => setAlignmentBlockSize(Number(event.target.value))}>
                  {ALIGNMENT_BLOCK_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size} aa
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="alignment-scroll">
              {alignmentBlocks.map((block) => (
                <div className="alignment-block" key={block.index}>
                  {block.rows.map((row) => (
                    <div className="alignment-row" key={`${block.index}-${row.id}`}>
                      <span className="alignment-name">{row.label}</span>
                      <span className="alignment-pos">{row.start}</span>
                      <code>{row.chunk}</code>
                      <span className="alignment-pos">{row.end}</span>
                    </div>
                  ))}
                  <div className="alignment-row consensus-row">
                    <span className="alignment-name">Consensus</span>
                    <span />
                    <code>{block.consensus}</code>
                    <span />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {result?.records && (
          <div className="sequence-grid">
            {result.records.map((record) => (
              <article className="sequence-card" key={record.fastaId}>
                <header>
                  <h3>{speciesDisplayName(record)}</h3>
                  <span>{record.length} aa</span>
                </header>
                <p>{record.ensemblId}</p>
                <dl>
                  <div>
                    <dt>Protein</dt>
                    <dd>{record.targetProteinId ?? "-"}</dd>
                  </div>
                  <div>
                    <dt>Best hit</dt>
                    <dd>{record.selectionReason ?? "-"}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}

        {result?.identity && result.identity.length > 0 && (
          <div className="table-wrap">
            <h3>Identity vs human</h3>
            <table>
              <thead>
                <tr>
                  <th>Species</th>
                  <th>Identity</th>
                  <th>Matches</th>
                </tr>
              </thead>
              <tbody>
                {result.identity.map((row) => (
                  <tr key={row.species}>
                    <td>{identityLabel(row)}</td>
                    <td>{row.identity.toFixed(1)}%</td>
                    <td>
                      {row.matches} / {row.comparedResidues}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <details className="raw-output" open={!result?.alignment}>
          <summary>Raw FASTA / Clustal text</summary>
          <div className="text-grid">
            <label>
              Input FASTA
              <textarea readOnly value={result?.fasta ?? ""} placeholder="FASTA output" />
            </label>
            <label>
              Raw Clustal alignment
              <textarea readOnly value={result?.alignment ?? ""} placeholder="Alignment output" />
            </label>
          </div>
        </details>
      </section>
    </main>
  );
}
