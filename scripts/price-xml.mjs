// Family OS — פענוח קבצי שקיפות המחירים: gzip / zip / טקסט, UTF-8 / UTF-16 / windows-1255, XML בזרם (sax).
// שמות התגיות משתנים בין רשתות (רישיות, ManufactureName/ManufacturerName), ולכן הכול מושווה באותיות קטנות.
import zlib from "node:zlib";
import { Readable } from "node:stream";
import sax from "sax";
import { SourceError } from "./price-sources.mjs";

function inflated(buf) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) return Readable.from([buf]).pipe(zlib.createGunzip());
  if (buf.length > 30 && buf.readUInt32LE(0) === 0x04034b50) { // zip עם קובץ אחד
    const method = buf.readUInt16LE(8);
    const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
    if (method === 0) return Readable.from([buf.subarray(start, start + buf.readUInt32LE(18))]);
    if (method !== 8) throw new SourceError("FORMAT_ZIP");
    return Readable.from([buf.subarray(start)]).pipe(zlib.createInflateRaw());
  }
  return Readable.from([buf]);
}

function encodingOf(head) {
  if (head[0] === 0xff && head[1] === 0xfe) return "utf-16le";
  if (head[0] === 0xfe && head[1] === 0xff) return "utf-16be";
  if (head[0] === 0x3c && head[1] === 0) return "utf-16le";
  const declared = /encoding=["']([\w-]+)["']/i.exec(head.subarray(0, 200).toString("latin1"))?.[1]?.toLowerCase();
  return declared === "windows-1255" ? "windows-1255" : "utf-8";
}

// עובר על כל אלמנט שיש לו אלמנטי-בן, ומעביר ל-onElement את שדות הטקסט הישירים שלו.
export async function walkXml(buf, onElement) {
  const parser = sax.parser(false, { lowercase: true, trim: true });
  const stack = [];
  const tags = new Set();
  let elements = 0;
  parser.onopentag = (node) => {
    tags.add(node.name);
    stack.push({ name: node.name, fields: {}, text: "", children: false });
  };
  parser.ontext = parser.oncdata = (t) => { if (stack.length) stack[stack.length - 1].text += t; };
  parser.onclosetag = () => {
    const node = stack.pop();
    if (!node) return;
    const parent = stack[stack.length - 1];
    if (parent) parent.children = true;
    if (node.children) { elements++; onElement(node.fields, node.name); }
    else if (parent) parent.fields[node.name] = node.text.trim();
  };
  parser.onerror = () => { parser.error = null; parser.resume(); }; // תו בעייתי לא מפיל את כל הקובץ
  let decoder = null;
  let size = 0;
  try {
    for await (const chunk of inflated(buf)) {
      size += chunk.length;
      decoder ||= new TextDecoder(encodingOf(chunk));
      parser.write(decoder.decode(chunk, { stream: true }));
    }
  } catch (e) {
    throw e instanceof SourceError ? e : new SourceError("FORMAT_COMPRESSED");
  }
  if (decoder) parser.write(decoder.decode());
  parser.close();
  return { tags: [...tags], elements, size };
}

export async function parseStores(buf) {
  const stores = [];
  const info = await walkXml(buf, (f) => {
    if (f.storeid === undefined || f.storename === undefined) return;
    stores.push({ storeId: Number(f.storeid), storeName: f.storename, city: f.city || "", address: f.address || "" });
  });
  return { ...info, stores };
}

const num = (s) => { const n = Number(String(s ?? "").replace(",", "")); return Number.isFinite(n) ? n : null; };

// רשומת פריט גולמית → צורה אחידה (null אם אין ברקוד/מחיר תקין).
export function toItem(f) {
  const barcode = String(f.itemcode ?? "").trim();
  const price = num(f.itemprice);
  if (!barcode || price == null || price <= 0) return null;
  return {
    barcode,
    name: f.itemname || f.itemnm || "",
    manufacturer: f.manufacturename || f.manufacturername || "",
    quantity: num(f.quantity),
    unitQty: f.unitqty || "",
    unitOfMeasure: f.unitofmeasure || "",
    weighted: [f.bisweighted, f.blsweighted].some((v) => String(v).trim() === "1"),
    price,
    unitPrice: num(f.unitofmeasureprice),
  };
}

export async function parsePrices(buf, onItem) {
  let count = 0;
  const info = await walkXml(buf, (f) => {
    if (f.itemcode === undefined) return;
    const item = toItem(f);
    if (item) { count++; onItem(item); }
  });
  return { ...info, count };
}
