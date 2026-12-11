#!/usr/bin/env node
// Recomprime as fotos JPEG já guardadas no Supabase Storage, sem perda visível.
//
// - Mesmo caminho e mesmo formato (JPEG): nenhum link ou registro do banco muda.
// - Mesma resolução; EXIF (data, GPS, orientação) é mantido.
// - Regrava com mozjpeg (qualidade 85 por padrão) e só troca o arquivo se ficar pelo menos 15% menor.
// - Fora por padrão: vehicle-fuel-proofs. O hash (sha256) dessas fotos fica gravado no abastecimento como prova;
//   regravar o arquivo faria o hash guardado não bater mais com a foto. E elas já sobem pequenas (1600px).
//
// Uso (por padrão só SIMULA; nada é alterado sem --apply):
//   node scripts/recompress-photos.mjs --measure                      # só mede o tamanho de cada bucket (não baixa nada)
//   node scripts/recompress-photos.mjs --sample 30                    # baixa 30 fotos e estima a economia
//   node scripts/recompress-photos.mjs --sample 10 --preview-dir tmp  # salva antes/depois para comparar no olho
//   node scripts/recompress-photos.mjs --apply --backup-dir D:/backup-fotos   # regrava (guarda as originais antes)
//
// Opções:
//   --env <arquivo>         .env com NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (padrão: .env.local)
//   --bucket <nome>         pode repetir; padrão: report-photos, vehicle-checklist-photos, route-expense-receipts
//   --prefix <pasta>        só uma pasta do bucket (ex.: uma OS ou uma unidade)
//   --quality <n>           qualidade mozjpeg (padrão 85)
//   --min-saving <0-1>      economia mínima para trocar o arquivo (padrão 0.15)
//   --min-size <KB>         ignora fotos menores que isso (padrão 300)
//   --limit <n>             processa no máximo n fotos
//   --concurrency <n>       fotos em paralelo (padrão 4)
//   --backup-dir <pasta>    com --apply: grava a original aqui antes de sobrescrever (recomendado)
//   --no-backup             com --apply: aceita sobrescrever sem cópia local
//
// Pode rodar de novo: o que já foi feito fica em scripts/.recompress-log/<bucket>.jsonl e é pulado.

import { createClient } from "@supabase/supabase-js";
import dotenv from "dotenv";
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_BUCKETS = ["report-photos", "vehicle-checklist-photos", "route-expense-receipts"];
const LOG_DIR = path.join("scripts", ".recompress-log");

function parseArgs(argv) {
  const o = { env: ".env.local", buckets: [], quality: 85, minSaving: 0.15, minSizeKb: 300, concurrency: 4 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Falta o valor de ${a}`);
      return v;
    };
    switch (a) {
      case "--env": o.env = next(); break;
      case "--bucket": o.buckets.push(next()); break;
      case "--prefix": o.prefix = next().replace(/^\/+|\/+$/g, ""); break;
      case "--quality": o.quality = Number(next()); break;
      case "--min-saving": o.minSaving = Number(next()); break;
      case "--min-size": o.minSizeKb = Number(next()); break;
      case "--limit": o.limit = Number(next()); break;
      case "--concurrency": o.concurrency = Number(next()); break;
      case "--sample": o.sample = Number(next()); break;
      case "--preview-dir": o.previewDir = next(); break;
      case "--backup-dir": o.backupDir = next(); break;
      case "--no-backup": o.noBackup = true; break;
      case "--measure": o.measure = true; break;
      case "--apply": o.apply = true; break;
      case "-h": case "--help": o.help = true; break;
      default: throw new Error(`Opção desconhecida: ${a}`);
    }
  }
  if (!o.buckets.length) o.buckets = DEFAULT_BUCKETS;
  if (!(o.quality >= 50 && o.quality <= 100)) throw new Error("--quality entre 50 e 100");
  if (!(o.minSaving >= 0 && o.minSaving < 1)) throw new Error("--min-saving entre 0 e 1");
  if (o.apply && o.sample) throw new Error("--apply e --sample não andam juntos");
  if (o.apply && !o.backupDir && !o.noBackup) throw new Error("Com --apply, passe --backup-dir <pasta> (recomendado) ou --no-backup");
  return o;
}

const mb = (n) => (n / 1024 / 1024).toFixed(1) + " MB";
const isJpeg = (f) => /^image\/jpe?g$/i.test(f.mimetype || "") || (!f.mimetype && /\.jpe?g$/i.test(f.name));

/** Lista todos os arquivos do bucket (a API do Storage lista uma pasta por vez). */
async function listAll(storage, bucket, prefix = "") {
  const out = [];
  const pending = [prefix];
  while (pending.length) {
    const dir = pending.pop();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await storage.from(bucket).list(dir, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`Listar ${bucket}/${dir}: ${error.message}`);
      for (const item of data) {
        const full = dir ? `${dir}/${item.name}` : item.name;
        if (item.id === null) pending.push(full); // pasta
        else out.push({ name: full, size: item.metadata?.size ?? 0, mimetype: item.metadata?.mimetype ?? "" });
      }
      if (data.length < 1000) break;
    }
  }
  return out;
}

function readDone(bucket) {
  const file = path.join(LOG_DIR, `${bucket}.jsonl`);
  const done = new Set();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { done.add(JSON.parse(line).path); } catch { /* linha cortada: refaz */ }
    }
  }
  return done;
}

async function recompress(buffer, quality) {
  // keepMetadata: EXIF/ICC continuam (inclusive a orientação, então os pixels não são girados).
  return sharp(buffer, { failOn: "none" }).keepMetadata().jpeg({ quality, mozjpeg: true }).toBuffer();
}

async function pool(items, n, worker) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
    while (i < items.length) await worker(items[i++]);
  }));
}

function pickSample(files, n) {
  // Espalha a amostra pelo bucket inteiro (fotos antigas e novas), não só as primeiras.
  if (files.length <= n) return files;
  const step = files.length / n;
  return Array.from({ length: n }, (_, k) => files[Math.floor(k * step)]);
}

async function processBucket(storage, bucket, o) {
  console.log(`\n== ${bucket}${o.prefix ? ` (${o.prefix})` : ""}`);
  const all = await listAll(storage, bucket, o.prefix);
  const total = all.reduce((s, f) => s + f.size, 0);
  const jpegs = all.filter(isJpeg);
  const jpegBytes = jpegs.reduce((s, f) => s + f.size, 0);
  const byType = {};
  for (const f of all) {
    const t = f.mimetype || "(sem tipo)";
    byType[t] ??= { n: 0, bytes: 0 };
    byType[t].n++; byType[t].bytes += f.size;
  }
  console.log(`   ${all.length} arquivos, ${mb(total)} no total`);
  for (const [t, v] of Object.entries(byType).sort((a, b) => b[1].bytes - a[1].bytes)) {
    console.log(`     ${t.padEnd(18)} ${String(v.n).padStart(6)} arquivos  ${mb(v.bytes).padStart(10)}`);
  }
  if (o.measure) return { total, jpegBytes, before: 0, after: 0, changed: 0 };

  const done = readDone(bucket);
  let candidates = jpegs.filter((f) => f.size >= o.minSizeKb * 1024 && !done.has(f.name));
  if (o.sample) candidates = pickSample(candidates, o.sample);
  if (o.limit) candidates = candidates.slice(0, o.limit);
  console.log(`   ${candidates.length} fotos JPEG a processar (${done.size} já feitas em rodadas anteriores)`);

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const log = o.apply ? fs.createWriteStream(path.join(LOG_DIR, `${bucket}.jsonl`), { flags: "a" }) : null;
  const stats = { total, jpegBytes, before: 0, after: 0, changed: 0, skipped: 0, failed: 0 };
  let count = 0;

  await pool(candidates, o.concurrency, async (f) => {
    try {
      const { data, error } = await storage.from(bucket).download(f.name);
      if (error || !data) throw new Error(error?.message || "download vazio");
      const original = Buffer.from(await data.arrayBuffer());
      const smaller = await recompress(original, o.quality);
      const saving = 1 - smaller.length / original.length;
      const worth = saving >= o.minSaving;
      stats.before += original.length;
      stats.after += worth ? smaller.length : original.length;

      if (o.previewDir && worth) {
        const base = path.join(o.previewDir, bucket, f.name.replace(/\.\w+$/, ""));
        fs.mkdirSync(path.dirname(base), { recursive: true });
        fs.writeFileSync(`${base}.antes.jpg`, original);
        fs.writeFileSync(`${base}.depois.jpg`, smaller);
      }

      if (o.apply) {
        if (worth) {
          if (o.backupDir) {
            const dest = path.join(o.backupDir, bucket, f.name);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, original);
          }
          const { error: upError } = await storage.from(bucket).update(f.name, smaller, { contentType: "image/jpeg", upsert: true });
          if (upError) throw new Error("upload: " + upError.message);
          stats.changed++;
        } else stats.skipped++;
        log.write(JSON.stringify({ path: f.name, before: original.length, after: worth ? smaller.length : original.length, at: new Date().toISOString() }) + "\n");
      } else if (worth) stats.changed++; else stats.skipped++;
    } catch (e) {
      stats.failed++;
      console.warn(`   ! ${f.name}: ${e.message}`);
    }
    if (++count % 50 === 0) console.log(`   ... ${count}/${candidates.length}`);
  });
  log?.end();

  const pct = stats.before ? ((1 - stats.after / stats.before) * 100).toFixed(0) : "0";
  console.log(`   ${o.apply ? "Regravadas" : "Seriam regravadas"}: ${stats.changed}, sem ganho: ${stats.skipped}, erro: ${stats.failed}`);
  console.log(`   Processado: ${mb(stats.before)} -> ${mb(stats.after)} (${pct}% menor)`);
  if (o.sample && stats.before && candidates.length) {
    const eligible = jpegs.filter((f) => f.size >= o.minSizeKb * 1024).reduce((s, f) => s + f.size, 0);
    const est = eligible * (1 - stats.after / stats.before);
    console.log(`   Estimativa para o bucket inteiro: ~${mb(est)} a menos (de ${mb(total)})`);
  }
  return stats;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
    return;
  }
  dotenv.config({ path: o.env });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY precisam estar em ${o.env}`);
  const storage = createClient(url, key, { auth: { persistSession: false } }).storage;

  console.log(`Projeto: ${new URL(url).host}  |  modo: ${o.measure ? "medir" : o.apply ? "REGRAVAR" : "simular"}  |  qualidade ${o.quality}, mínimo ${o.minSaving * 100}% menor`);
  let saved = 0;
  for (const bucket of o.buckets) {
    const s = await processBucket(storage, bucket, o);
    saved += s.before - s.after;
  }
  if (!o.measure) console.log(`\nTotal ${o.apply ? "economizado" : "que seria economizado (no que foi processado)"}: ${mb(saved)}`);
}

main().catch((e) => {
  console.error("Erro:", e.message);
  process.exit(1);
});
