import { useEffect, useMemo, useState } from "react";
import { sc, getCompanyId } from "../lib/company";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/formatDate";
import { round2, stateCodeFromGstin, stateName, taxSplit } from "../lib/gst";

type Vendor = {
  id: number;
  vendor_name?: string | null;
  business_name?: string | null;
  vendor_code?: string | null;
  gstin?: string | null;
  state_code?: string | null;
  state_name?: string | null;
  address?: string | null;
};

type PurchaseRow = {
  id: number;
  inward_no: string | null;
  purchase_no: string | null;
  purchase_date: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  vendor_code: string | null;
  item_name: string | null;
  item_code: string | null;
  quantity: number | null;
  rate: number | null;
  purchase_rate?: number | null;
  total_amount: number | null;
  vendor_gstin?: string | null;
  hsn_code?: string | null;
  gst_percent?: number | null;
  taxable_value?: number | null;
  cgst_amount?: number | null;
  sgst_amount?: number | null;
  igst_amount?: number | null;
  supply_type?: string | null;
  entry_type?: string | null;
  original_inward_no?: string | null;
  remarks?: string | null;
};

const today = () => new Date().toISOString().slice(0, 10);
const inr = (n: number) =>
  `₹ ${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function PurchaseReturns() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [company, setCompany] = useState<{ name: string; gstin: string; state_code: string; state_name: string; address: string; phone: string }>(
    { name: "", gstin: "", state_code: "", state_name: "", address: "", phone: "" },
  );
  const [gstEnabled, setGstEnabled] = useState(false);

  const [selectedVendorId, setSelectedVendorId] = useState("");
  const [returnDate, setReturnDate] = useState(today());
  const [reason, setReason] = useState("Purchase Return");
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [vendorRes, purRes, compRes, settingsRes] = await Promise.all([
        sc("vendors").select("*").order("business_name"),
        sc("purchases").select("*").order("id", { ascending: false }),
        supabase
          .from("companies")
          .select("id, tax_mode, gstin, state_code, state_name, address, phone")
          .eq("id", getCompanyId())
          .limit(1),
        sc("company_settings").select("*").limit(1),
      ]);
      setVendors((vendorRes.data || []) as Vendor[]);
      setPurchases((purRes.data || []) as PurchaseRow[]);

      const comp: any = (compRes.data || [])[0];
      if (comp) {
        const code =
          String(comp.state_code || "").trim() ||
          stateCodeFromGstin(String(comp.gstin || "")) ||
          "";
        const taxMode = String(comp.tax_mode || "").trim().toLowerCase();
        setGstEnabled(taxMode !== "non-gst" && (Boolean(comp.gstin) || Boolean(code)));
        setCompany((prev) => ({
          ...prev,
          name: comp.name || prev.name,
          gstin: comp.gstin || "",
          state_code: code,
          state_name: comp.state_name || stateName(code) || "",
          address: comp.address || prev.address,
          phone: comp.phone || prev.phone,
        }));
      }
      const settings: any = (settingsRes.data || [])[0];
      if (settings) {
        setCompany((prev) => ({
          ...prev,
          name: settings.business_name || prev.name,
          address: settings.business_address || prev.address,
          phone: settings.phone || prev.phone,
          gstin: settings.gstin || prev.gstin,
        }));
      }
    } catch (err: any) {
      console.error("Purchase return load error:", err);
      alert("Purchase return data load nahi hua. Migration / internet check karein.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const vendorsById = useMemo(() => {
    const map = new Map<number, Vendor>();
    vendors.forEach((v) => map.set(Number(v.id), v));
    return map;
  }, [vendors]);

  const selectedVendor = vendorsById.get(Number(selectedVendorId));

  const vendorStateCode =
    String(selectedVendor?.state_code || "").trim() ||
    stateCodeFromGstin(String(selectedVendor?.gstin || "")) ||
    "";

  const interState = Boolean(
    gstEnabled &&
      company.state_code &&
      vendorStateCode &&
      company.state_code !== vendorStateCode,
  );
  const supplyType = interState ? "Inter-State" : "Intra-State";

  // Sirf original purchase lines — return rows yahan nahi dikhne chahiye.
  const vendorPurchaseLines = useMemo(() => {
    if (!selectedVendorId) return [];
    return purchases.filter(
      (p) =>
        (p.entry_type || "Purchase") !== "Purchase Return" &&
        Number(p.quantity || 0) > 0 &&
        (String(p.vendor_id || "") === String(selectedVendorId) ||
          String(p.vendor_name || "").trim().toLowerCase() ===
            String(selectedVendor?.business_name || selectedVendor?.vendor_name || "").trim().toLowerCase()),
    );
  }, [purchases, selectedVendorId, selectedVendor]);

  // Har original inward line ke against pehle se kitna return ho chuka hai.
  const returnedByLine = useMemo(() => {
    const map: Record<string, number> = {};
    purchases.forEach((p) => {
      if ((p.entry_type || "Purchase") !== "Purchase Return") return;
      const key = `${p.original_inward_no || ""}|${p.item_name || ""}`;
      map[key] = (map[key] || 0) + Math.abs(Number(p.quantity) || 0);
    });
    return map;
  }, [purchases]);

  const lines = useMemo(
    () =>
      vendorPurchaseLines.map((p) => {
        const inwardNo = String(p.inward_no || p.purchase_no || `INW-${p.id}`);
        const key = `${inwardNo}|${p.item_name || ""}`;
        const originalQty = Math.abs(Number(p.quantity) || 0);
        const returned = returnedByLine[key] || 0;
        return {
          ...p,
          key,
          inwardNo,
          originalQty,
          returned,
          available: Math.max(0, round2(originalQty - returned)),
        };
      }),
    [vendorPurchaseLines, returnedByLine],
  );

  const computedLines = lines.map((line) => {
    const qty = Math.min(line.available, Math.max(0, Number(returnQtys[line.key]) || 0));
    const rate = Number(line.rate || line.purchase_rate || 0);
    const taxable = round2(qty * rate);
    const split = gstEnabled
      ? taxSplit(taxable, Number(line.gst_percent) || 0, interState)
      : { taxable, cgst: 0, sgst: 0, igst: 0, total: taxable };
    return { line, qty, rate, ...split };
  });

  const activeLines = computedLines.filter((l) => l.qty > 0);
  const taxableTotal = round2(activeLines.reduce((s, l) => s + l.taxable, 0));
  const cgstTotal = round2(activeLines.reduce((s, l) => s + l.cgst, 0));
  const sgstTotal = round2(activeLines.reduce((s, l) => s + l.sgst, 0));
  const igstTotal = round2(activeLines.reduce((s, l) => s + l.igst, 0));
  const taxTotal = round2(cgstTotal + sgstTotal + igstTotal);
  const returnTotal = round2(taxableTotal + taxTotal);

  const returnRows = useMemo(() => {
    const grouped = new Map<
      string,
      { purchase_no: string; purchase_date: string; vendor_name: string; remarks: string; total: number; count: number }
    >();
    purchases.forEach((p) => {
      if ((p.entry_type || "Purchase") !== "Purchase Return") return;
      const no = String(p.purchase_no || p.inward_no || `PRET-${p.id}`);
      const row = grouped.get(no) || {
        purchase_no: no,
        purchase_date: String(p.purchase_date || ""),
        vendor_name: String(p.vendor_name || "—"),
        remarks: String(p.remarks || ""),
        total: 0,
        count: 0,
      };
      row.total += Number(p.total_amount) || 0;
      row.count += 1;
      grouped.set(no, row);
    });
    return [...grouped.values()].sort((a, b) =>
      String(b.purchase_date || "").localeCompare(String(a.purchase_date || "")),
    );
  }, [purchases]);

  const nextReturnNo = () => {
    const year = new Date().getFullYear();
    let max = 0;
    purchases.forEach((p) => {
      const m = String(p.purchase_no || "").match(/^PRET-(\d{4})-(\d+)$/i);
      if (m && Number(m[1]) === year) max = Math.max(max, Number(m[2]));
    });
    return `PRET-${year}-${String(max + 1).padStart(4, "0")}`;
  };

  const fillAll = () => {
    const next: Record<string, string> = {};
    lines.forEach((l) => {
      if (l.available > 0) next[l.key] = String(l.available);
    });
    setReturnQtys(next);
  };

  const handleSaveReturn = async () => {
    if (!selectedVendor) {
      alert("Pehle vendor select karein.");
      return;
    }
    if (activeLines.length === 0) {
      alert("Kam se kam ek item ki return quantity daalein.");
      return;
    }

    setSaving(true);
    try {
      const returnNo = nextReturnNo();
      const vendorGstin = String(selectedVendor.gstin || activeLines[0]?.line.vendor_gstin || "");
      const records = activeLines.map(({ line, qty, rate, taxable, cgst, sgst, igst }) => ({
        inward_no: returnNo,
        purchase_no: returnNo,
        purchase_date: returnDate,
        vendor_id: Number(selectedVendor.id),
        vendor_name: selectedVendor.business_name || selectedVendor.vendor_name || "Vendor",
        vendor_code: selectedVendor.vendor_code || "",
        item_name: line.item_name || "Item",
        item_code: line.item_code || "",
        quantity: -qty,
        rate,
        purchase_rate: rate,
        total_amount: -round2(taxable + cgst + sgst + igst),
        payment_mode: "",
        remarks: reason,
        vendor_gstin: vendorGstin || null,
        supply_type: supplyType,
        hsn_code: line.hsn_code || "",
        gst_percent: Number(line.gst_percent) || 0,
        taxable_value: -taxable,
        cgst_amount: -cgst,
        sgst_amount: -sgst,
        igst_amount: -igst,
        entry_type: "Purchase Return",
        original_inward_no: line.inwardNo,
      }));

      const { error } = await sc("purchases").insert(records);
      if (error) throw error;

      alert(
        `Purchase Return ${returnNo} save ho gaya.\nStock kam ho gaya aur purchase ITC reverse ho gaya.`,
      );
      setSelectedVendorId("");
      setReturnQtys({});
      setReason("Purchase Return");
      await loadData();
    } catch (err: any) {
      alert("Purchase Return save error: " + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteReturn = async (returnNo: string) => {
    if (!window.confirm(`Purchase Return ${returnNo} delete karein? Stock wapas add ho jayega.`)) return;
    try {
      const { error } = await sc("purchases")
        .delete()
        .eq("purchase_no", returnNo)
        .eq("entry_type", "Purchase Return");
      if (error) throw error;
      alert("Purchase Return delete ho gaya aur stock wapas adjust ho gaya.");
      await loadData();
    } catch (err: any) {
      alert("Delete error: " + (err.message || err));
    }
  };

  const handlePrintReturn = (returnNo: string) => {
    const rows = purchases.filter(
      (p) => (p.entry_type || "") === "Purchase Return" && String(p.purchase_no || p.inward_no) === returnNo,
    );
    if (rows.length === 0) return;
    const v = rows[0];
    const body = rows
      .map(
        (r, i) => `<tr>
          <td>${i + 1}</td>
          <td>${esc(r.item_name)}</td>
          <td>${esc(r.hsn_code || "—")}</td>
          <td style="text-align:right">${Math.abs(Number(r.quantity) || 0)}</td>
          <td style="text-align:right">${Number(r.rate || 0).toFixed(2)}</td>
          <td style="text-align:right">${Math.abs(Number(r.taxable_value) || 0).toFixed(2)}</td>
          <td style="text-align:right">${Math.abs(Number(r.total_amount) || 0).toFixed(2)}</td>
        </tr>`,
      )
      .join("");
    const html = `<!doctype html><html><head><title>Purchase Return ${esc(returnNo)}</title>
      <style>body{font-family:Arial,sans-serif;padding:24px;color:#0f172a}h1{font-size:22px;margin:0}h2{font-size:15px;margin:4px 0 18px;color:#475569}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #cbd5e1;padding:8px;font-size:13px}th{background:#f1f5f9;text-align:left}.right{text-align:right}.box{border:1px solid #cbd5e1;padding:12px;border-radius:8px;margin:12px 0}</style>
      </head><body>
      <h1>${esc(company.name)}</h1>
      <div>${esc(company.address)} ${company.phone ? " • " + esc(company.phone) : ""} ${company.gstin ? " • GSTIN: " + esc(company.gstin) : ""}</div>
      <h2>PURCHASE RETURN / DEBIT NOTE</h2>
      <div class="box">
        <strong>Return No:</strong> ${esc(returnNo)}<br/>
        <strong>Date:</strong> ${esc(fmtDate(v.purchase_date || ""))}<br/>
        <strong>Vendor:</strong> ${esc(v.vendor_name || "")}<br/>
        <strong>Reason:</strong> ${esc(v.remarks || "")}
      </div>
      <table><thead><tr><th>#</th><th>Item</th><th>HSN</th><th class="right">Qty</th><th class="right">Rate</th><th class="right">Taxable</th><th class="right">Total</th></tr></thead><tbody>${body}</tbody></table>
      <h3 style="text-align:right;margin-top:16px">Total: ${inr(rows.reduce((s, r) => s + Math.abs(Number(r.total_amount) || 0), 0))}</h3>
      <script>window.onload=function(){window.print()}</script>
      </body></html>`;
    const w = window.open("", "_blank", "width=900,height=700");
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
    }
  };

  return (
    <div style={{ width: "100%", padding: 10 }}>
      <div className="page-title" style={{ marginBottom: 16 }}>
        <div>
          <h1>Purchase Returns / Debit Notes</h1>
          <p>Vendor ko maal wapas — stock kam hota hai aur purchase ITC reverse ho jata hai.</p>
        </div>
      </div>

      <div className="customers-table-card" style={{ padding: 20, marginBottom: 20, border: "1px solid #e2e8f0" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1.4fr", gap: 15, marginBottom: 15 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>Vendor</label>
            <select
              value={selectedVendorId}
              onChange={(e) => {
                setSelectedVendorId(e.target.value);
                setReturnQtys({});
              }}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}
            >
              <option value="">-- Choose Vendor --</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.business_name || v.vendor_name} ({v.vendor_code || "—"})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>Return Date</label>
            <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }} />
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>Reason</label>
            <select value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}>
              <option>Purchase Return</option>
              <option>Damaged / Defective</option>
              <option>Wrong Item Received</option>
              <option>Excess Quantity</option>
              <option>Rate Difference</option>
              <option>Other</option>
            </select>
          </div>
        </div>

        {!selectedVendor ? (
          <div style={{ padding: 20, textAlign: "center", color: "#64748b", background: "#f8fafc", borderRadius: 8 }}>
            Return karne ke liye vendor select karein.
          </div>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ fontSize: 15, margin: 0, color: "#334155" }}>
                {selectedVendor.business_name || selectedVendor.vendor_name} ki purchase lines
              </h3>
              <button onClick={fillAll} style={{ padding: "7px 12px", background: "#e2e8f0", border: "none", borderRadius: 6, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                Fill Full Return
              </button>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 15 }}>
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left", fontSize: 13 }}>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd" }}>Item</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd" }}>Inward / PO</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 80 }}>Purchased</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 90 }}>Returned</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 100 }}>Return Qty</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 100 }}>Rate (₹)</th>
                    {gstEnabled && <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 80 }}>GST %</th>}
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 120 }}>Return Value</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={gstEnabled ? 8 : 7} style={{ padding: 16, textAlign: "center", color: "#64748b" }}>
                        Is vendor ki koi purchase line nahi mili.
                      </td>
                    </tr>
                  ) : (
                    lines.map((line) => {
                      const qty = Math.min(line.available, Math.max(0, Number(returnQtys[line.key]) || 0));
                      const rate = Number(line.rate || line.purchase_rate || 0);
                      return (
                        <tr key={line.key}>
                          <td style={{ padding: 8 }}>
                            <strong>{line.item_name}</strong>
                            {line.item_code ? <div style={{ fontSize: 11, color: "#64748b" }}>{line.item_code}</div> : null}
                          </td>
                          <td style={{ padding: 8, fontSize: 12 }}>
                            <div>{line.inwardNo}</div>
                            <div style={{ color: "#64748b" }}>{fmtDate(line.purchase_date || "")}</div>
                          </td>
                          <td style={{ padding: 8 }}>{line.originalQty}</td>
                          <td style={{ padding: 8, color: line.returned > 0 ? "#dc2626" : "#64748b" }}>{line.returned}</td>
                          <td style={{ padding: 8 }}>
                            <input
                              type="number"
                              min={0}
                              max={line.available}
                              value={returnQtys[line.key] ?? ""}
                              onChange={(e) => setReturnQtys((prev) => ({ ...prev, [line.key]: e.target.value }))}
                              onFocus={(e) => e.target.select()}
                              disabled={line.available <= 0}
                              placeholder="0"
                              style={{ width: "100%", padding: 8, border: "1px solid #ccc", borderRadius: 4, fontWeight: "bold" }}
                            />
                            <div style={{ fontSize: 10, color: "#64748b" }}>Max {line.available}</div>
                          </td>
                          <td style={{ padding: 8 }}>₹ {rate.toFixed(2)}</td>
                          {gstEnabled && <td style={{ padding: 8 }}>{Number(line.gst_percent || 0)}%</td>}
                          <td style={{ padding: 8, fontWeight: "bold" }}>{inr(round2(qty * rate))}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", gap: 20, flexWrap: "wrap", background: "#f8fafc", padding: 15, borderRadius: 8 }}>
              <div style={{ fontSize: 12, color: "#475569" }}>
                <div><strong>Reason:</strong> {reason}</div>
                <div><strong>Supply:</strong> {supplyType}</div>
                {gstEnabled && (
                  <div style={{ marginTop: 6 }}>
                    <div>Taxable: {inr(taxableTotal)}</div>
                    {interState ? <div>IGST: {inr(igstTotal)}</div> : <div>CGST: {inr(cgstTotal)} • SGST: {inr(sgstTotal)}</div>}
                  </div>
                )}
              </div>
              <div style={{ textAlign: "right" }}>
                <span style={{ fontSize: 11, color: "#64748b", fontWeight: "bold" }}>Total Debit Note</span>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#b91c1c" }}>{inr(returnTotal)}</div>
              </div>
            </div>

            <button
              onClick={handleSaveReturn}
              disabled={saving || activeLines.length === 0}
              className="customer-primary-button"
              style={{ width: "100%", marginTop: 18, background: "#dc2626", justifyContent: "center", padding: 14, fontSize: 16 }}
            >
              {saving ? "Saving Purchase Return..." : "Create Debit Note & Return Stock"}
            </button>
          </>
        )}
      </div>

      <div className="customers-table-card">
        <div className="customers-toolbar"><h2>Debit Notes / Purchase Returns</h2></div>
        <div className="customer-table-wrapper">
          <table className="customer-table">
            <thead>
              <tr style={{ background: "#f8fafc" }}>
                <th>Return No</th>
                <th>Date</th>
                <th>Vendor</th>
                <th>Reason</th>
                <th style={{ textAlign: "right" }}>Items</th>
                <th style={{ textAlign: "right" }}>Total</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }}>Loading...</td></tr>
              ) : returnRows.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }}>Abhi koi purchase return nahi hai.</td></tr>
              ) : (
                returnRows.map((r) => (
                  <tr key={r.purchase_no}>
                    <td><strong>{r.purchase_no}</strong></td>
                    <td>{fmtDate(r.purchase_date)}</td>
                    <td>{r.vendor_name}</td>
                    <td>{r.remarks || "—"}</td>
                    <td style={{ textAlign: "right" }}>{r.count}</td>
                    <td style={{ textAlign: "right" }}><strong style={{ color: "#b91c1c" }}>{inr(r.total)}</strong></td>
                    <td style={{ display: "flex", gap: 6 }}>
                      <button onClick={() => handlePrintReturn(r.purchase_no)} style={{ background: "#16a34a", color: "white", border: "none", padding: "6px 10px", borderRadius: 4, cursor: "pointer", fontWeight: "bold" }}>🖨️ Print</button>
                      <button onClick={() => handleDeleteReturn(r.purchase_no)} style={{ background: "#dc2626", color: "white", border: "none", padding: "6px 10px", borderRadius: 4, cursor: "pointer", fontWeight: "bold" }}>🗑️ Delete</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default PurchaseReturns;
