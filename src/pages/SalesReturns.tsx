import { useEffect, useMemo, useState } from "react";
import { sc, getCompanyId } from "../lib/company";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/formatDate";
import { round2, roundOff, stateCodeFromGstin, stateName, taxSplit } from "../lib/gst";
import {
  buildSalesInvoiceBody,
  makeDefaultCompany,
  openPrintWindow,
  type InvoicePrintCompany,
} from "../lib/salesInvoiceTemplate";

type Customer = {
  id: number;
  customer_name: string;
  business_name?: string | null;
  mobile?: string | null;
  business_address?: string | null;
  address?: string | null;
  gst_number?: string | null;
  state_code?: string | null;
  state_name?: string | null;
};

type Invoice = {
  id: number;
  invoice_no: string;
  invoice_date: string;
  customer_id: number;
  invoice_type: string;
  total_amount: number;
  taxable_amount?: number | null;
  cgst_amount?: number | null;
  sgst_amount?: number | null;
  igst_amount?: number | null;
  round_off?: number | null;
  place_of_supply?: string | null;
  supply_type?: string | null;
  customer_gstin?: string | null;
  original_invoice_no?: string | null;
  sales_channel?: string | null;
};

type InvoiceItem = {
  id: number;
  invoice_id: number;
  inward_no: string | null;
  item_id: number | null;
  item_name: string | null;
  quantity: number | null;
  rate: number | null;
  total: number | null;
  cost_rate: number | null;
  hsn_code?: string | null;
  gst_percent?: number | null;
};

const today = () => new Date().toISOString().slice(0, 10);
const inr = (n: number) =>
  `₹ ${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function SalesReturns() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoiceItems, setInvoiceItems] = useState<InvoiceItem[]>([]);
  const [company, setCompany] = useState<InvoicePrintCompany>(() => makeDefaultCompany());
  const [companyStateCode, setCompanyStateCode] = useState("");
  const [gstEnabled, setGstEnabled] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const [returnDate, setReturnDate] = useState(today());
  const [reason, setReason] = useState("Customer Return");
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [printingId, setPrintingId] = useState<number | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [custRes, invRes, itemRes, compRes, settingsRes] = await Promise.all([
        sc("customers").select("*").order("business_name"),
        sc("invoices").select("*").order("invoice_date", { ascending: false }),
        sc("invoice_items").select("*"),
        supabase
          .from("companies")
          .select("id, tax_mode, gstin, state_code, state_name")
          .eq("id", getCompanyId())
          .limit(1),
        sc("company_settings").select("*").limit(1),
      ]);

      setCustomers((custRes.data || []) as Customer[]);
      setInvoices((invRes.data || []) as Invoice[]);
      setInvoiceItems((itemRes.data || []) as InvoiceItem[]);

      const comp: any = (compRes.data || [])[0];
      if (comp) {
        const code =
          String(comp.state_code || "").trim() ||
          stateCodeFromGstin(String(comp.gstin || "")) ||
          "";
        setCompanyStateCode(code);
        const taxMode = String(comp.tax_mode || "").trim().toLowerCase();
        setGstEnabled(taxMode !== "non-gst" && (Boolean(comp.gstin) || Boolean(code)));
      }

      const settings: any = (settingsRes.data || [])[0];
      if (settings) {
        setCompany((prev) => ({
          ...prev,
          name: settings.business_name || prev.name,
          tagline: settings.tagline || prev.tagline,
          address: settings.business_address || prev.address,
          phone: settings.phone || "",
          email: settings.email || "",
          gstin: settings.gstin || "",
          pan: settings.pan || "",
          state_code: settings.state_code || prev.state_code,
          state_name: settings.state || prev.state_name,
          udyam_number: settings.udyam_number || prev.udyam_number,
          bank_name: settings.bank_name || "",
          bank_account_holder: settings.bank_account_holder || "",
          bank_account_number: settings.bank_account_number || "",
          bank_ifsc: settings.bank_ifsc || "",
          upi_id: settings.upi_id || "",
          signature_name: settings.signature_name || prev.signature_name,
          website: settings.website || "",
          sales_terms: settings.sales_terms || "",
        }));
      }
    } catch (err: any) {
      console.error("Sales return load error:", err);
      alert("Sales return data load nahi hua. Internet / migration check karein.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const customersById = useMemo(() => {
    const map = new Map<number, Customer>();
    customers.forEach((c) => map.set(Number(c.id), c));
    return map;
  }, [customers]);

  const salesInvoices = useMemo(
    () => invoices.filter((inv) => inv.invoice_type !== "Credit Note"),
    [invoices],
  );
  const creditNotes = useMemo(
    () => invoices.filter((inv) => inv.invoice_type === "Credit Note"),
    [invoices],
  );

  const customerInvoices = useMemo(
    () =>
      salesInvoices.filter(
        (inv) => String(inv.customer_id) === String(selectedCustomerId),
      ),
    [salesInvoices, selectedCustomerId],
  );

  const selectedInvoice = salesInvoices.find(
    (inv) => String(inv.id) === String(selectedInvoiceId),
  );
  const selectedCustomer = customersById.get(Number(selectedCustomerId));

  // Selected original invoice ke against pehle se kitni qty return ho chuki hai.
  const returnedByLine = useMemo(() => {
    const map: Record<string, number> = {};
    if (!selectedInvoice) return map;
    const creditIds = new Set(
      creditNotes
        .filter((cn) => cn.original_invoice_no === selectedInvoice.invoice_no)
        .map((cn) => Number(cn.id)),
    );
    invoiceItems.forEach((it) => {
      if (!creditIds.has(Number(it.invoice_id))) return;
      const key = `${it.inward_no || ""}|${it.item_name || ""}`;
      map[key] = (map[key] || 0) + Math.abs(Number(it.quantity) || 0);
    });
    return map;
  }, [creditNotes, invoiceItems, selectedInvoice]);

  const originalLines = useMemo(() => {
    if (!selectedInvoice) return [];
    return invoiceItems
      .filter((it) => Number(it.invoice_id) === Number(selectedInvoice.id))
      .map((it) => {
        const key = `${it.inward_no || ""}|${it.item_name || ""}`;
        const originalQty = Math.abs(Number(it.quantity) || 0);
        const returned = returnedByLine[key] || 0;
        return {
          ...it,
          key,
          originalQty,
          returned,
          available: Math.max(0, round2(originalQty - returned)),
        };
      })
      .filter((it) => it.originalQty > 0);
  }, [selectedInvoice, invoiceItems, returnedByLine]);

  // GST split — customer/company state se intra vs inter decide hota hai.
  const customerGstin = String(selectedCustomer?.gst_number || "");
  const customerStateCode =
    String(selectedCustomer?.state_code || "").trim() ||
    stateCodeFromGstin(customerGstin) ||
    "";
  const placeOfSupplyCode = customerStateCode || companyStateCode;
  const interState = Boolean(
    gstEnabled &&
      companyStateCode &&
      customerStateCode &&
      companyStateCode !== customerStateCode,
  );
  const supplyType = interState ? "Inter-State" : "Intra-State";
  const placeOfSupplyName =
    String(selectedCustomer?.state_name || "").trim() ||
    stateName(placeOfSupplyCode) ||
    stateName(companyStateCode) ||
    "";

  const computedLines = originalLines.map((line) => {
    const qty = Math.min(
      line.available,
      Math.max(0, Number(returnQtys[line.key]) || 0),
    );
    const taxable = round2(qty * (Number(line.rate) || 0));
    const split = gstEnabled
      ? taxSplit(taxable, Number(line.gst_percent) || 0, interState)
      : { taxable, cgst: 0, sgst: 0, igst: 0, total: taxable };
    return { line, qty, ...split };
  });

  const activeLines = computedLines.filter((l) => l.qty > 0);
  const taxableTotal = round2(activeLines.reduce((s, l) => s + l.taxable, 0));
  const cgstTotal = round2(activeLines.reduce((s, l) => s + l.cgst, 0));
  const sgstTotal = round2(activeLines.reduce((s, l) => s + l.sgst, 0));
  const igstTotal = round2(activeLines.reduce((s, l) => s + l.igst, 0));
  const grossTotal = round2(taxableTotal + cgstTotal + sgstTotal + igstTotal);
  const roundOffValue = gstEnabled ? roundOff(grossTotal) : 0;
  const creditTotal = round2(grossTotal + roundOffValue);

  const fillAll = () => {
    const next: Record<string, string> = {};
    originalLines.forEach((line) => {
      if (line.available > 0) next[line.key] = String(line.available);
    });
    setReturnQtys(next);
  };

  const handleSaveReturn = async () => {
    if (!selectedInvoice) {
      alert("Pehle original sales invoice select karein.");
      return;
    }
    if (activeLines.length === 0) {
      alert("Kam se kam ek item ki return quantity daalein.");
      return;
    }
    const over = activeLines.find((l) => l.qty > l.line.available + 0.00001);
    if (over) {
      alert(`${over.line.item_name} ki return qty available (${over.line.available}) se zyada hai.`);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        p_mode: "create",
        p_editing_invoice_id: null,
        p_invoice_date: returnDate,
        p_customer_id: Number(selectedCustomerId),
        p_job_card_id: null,
        p_invoice_type: "Credit Note",
        p_total_amount: -creditTotal,
        p_lines: activeLines.map(({ line, qty, taxable, cgst, sgst, igst }) => ({
          inward_no: line.inward_no || "",
          item_id: line.item_id ? Number(line.item_id) : null,
          item_name: line.item_name || "",
          quantity: -qty,
          rate: Number(line.rate) || 0,
          total: -taxable,
          cost_rate: Number(line.cost_rate) || 0,
          source: "Spare Part",
          hsn_code: line.hsn_code || "",
          gst_percent: Number(line.gst_percent) || 0,
          taxable_value: -taxable,
          cgst_amount: -cgst,
          sgst_amount: -sgst,
          igst_amount: -igst,
        })),
        p_old_items: [],
        p_tax: {
          place_of_supply: placeOfSupplyName,
          place_of_supply_code: placeOfSupplyCode || "",
          supply_type: supplyType,
          customer_gstin: customerGstin,
          taxable_amount: -taxableTotal,
          cgst_amount: -cgstTotal,
          sgst_amount: -sgstTotal,
          igst_amount: -igstTotal,
          round_off: -roundOffValue,
        },
        p_company_id: getCompanyId(),
      };

      const { data: result, error } = await supabase.rpc("save_invoice_atomic", payload);
      if (error) throw error;

      const creditId = Number((result as any)?.invoice_id || 0);
      if (creditId) {
        try {
          const { error: metaError } = await supabase
            .from("invoices")
            .update({
              original_invoice_no: selectedInvoice.invoice_no,
              sales_channel: "Return / Credit Note",
            })
            .eq("id", creditId);
          if (metaError) console.warn("Credit note link save nahi hua:", metaError.message);
        } catch (metaErr) {
          console.warn("Credit note link save nahi hua:", metaErr);
        }
      }

      alert(
        `Credit Note ${(result as any)?.invoice_no || ""} ban gaya.\nStock wapas add ho gaya aur GST reversal ho gaya.`,
      );
      setSelectedInvoiceId("");
      setReturnQtys({});
      setReason("Customer Return");
      await loadData();
    } catch (err: any) {
      alert("Credit Note save error: " + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCreditNote = async (cn: Invoice) => {
    if (!window.confirm(`Credit Note ${cn.invoice_no} delete karein? Isse stock aur GST reversal hat jayega.`)) {
      return;
    }
    try {
      const { error } = await supabase.rpc("delete_invoice_atomic", {
        p_invoice_id: cn.id,
        p_company_id: getCompanyId(),
      });
      if (error) throw error;
      alert("Credit Note delete ho gaya aur stock wapas adjust ho gaya.");
      await loadData();
    } catch (err: any) {
      alert("Delete error: " + (err.message || err));
    }
  };

  const handlePrintCreditNote = async (cn: Invoice) => {
    setPrintingId(cn.id);
    try {
      const items = invoiceItems.filter((it) => Number(it.invoice_id) === Number(cn.id));
      const customer = customersById.get(Number(cn.customer_id)) || null;
      const body = await buildSalesInvoiceBody({
        invoice: cn,
        customer,
        items,
        receivedAmount: 0,
        COMPANY: company,
      });
      openPrintWindow("Credit Note - " + cn.invoice_no, body, company, {
        mobile: customer?.mobile || undefined,
        message: `Credit Note ${cn.invoice_no} — ${customer?.business_name || customer?.customer_name || "Customer"} — amount ₹${Math.abs(Number(cn.total_amount) || 0).toFixed(2)}.`,
      });
    } catch (err: any) {
      alert("Credit Note print error: " + (err.message || err));
    } finally {
      setPrintingId(null);
    }
  };

  const creditNoteRows = useMemo(
    () =>
      [...creditNotes].sort((a, b) =>
        String(b.invoice_date || "").localeCompare(String(a.invoice_date || "")),
      ),
    [creditNotes],
  );

  return (
    <div style={{ width: "100%", padding: 10 }}>
      <div className="page-title" style={{ marginBottom: 16 }}>
        <div>
          <h1>Sales Returns / Credit Notes</h1>
          <p>
            Online order return, customer return ya damaged item wapas — stock aur GST dono
            apne aap reverse ho jate hain.
          </p>
        </div>
      </div>

      <div
        className="customers-table-card"
        style={{ padding: 20, marginBottom: 20, border: "1px solid #e2e8f0" }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1.4fr 1fr", gap: 15, marginBottom: 15 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>
              Customer
            </label>
            <select
              value={selectedCustomerId}
              onChange={(e) => {
                setSelectedCustomerId(e.target.value);
                setSelectedInvoiceId("");
                setReturnQtys({});
              }}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}
            >
              <option value="">-- Choose Customer --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.business_name || c.customer_name} ({c.mobile || "—"})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>
              Original Invoice
            </label>
            <select
              value={selectedInvoiceId}
              onChange={(e) => {
                setSelectedInvoiceId(e.target.value);
                setReturnQtys({});
              }}
              disabled={!selectedCustomerId}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}
            >
              <option value="">-- Choose Invoice --</option>
              {customerInvoices.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoice_no} — {fmtDate(inv.invoice_date)} — ₹{Number(inv.total_amount || 0).toLocaleString("en-IN")}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>
              Return Date
            </label>
            <input
              type="date"
              value={returnDate}
              onChange={(e) => setReturnDate(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}
            />
          </div>

          <div>
            <label style={{ fontSize: 12, fontWeight: "bold", display: "block", marginBottom: 5 }}>
              Reason
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              style={{ width: "100%", padding: 10, borderRadius: 6, border: "1px solid #ccc" }}
            >
              <option>Customer Return</option>
              <option>Damaged / Defective</option>
              <option>Wrong Item Delivered</option>
              <option>RTO (Return To Origin)</option>
              <option>Order Cancelled</option>
              <option>Other</option>
            </select>
          </div>
        </div>

        {!selectedInvoice ? (
          <div style={{ padding: 20, textAlign: "center", color: "#64748b", background: "#f8fafc", borderRadius: 8 }}>
            Return karne ke liye customer aur original invoice select karein.
          </div>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ fontSize: 15, margin: 0, color: "#334155" }}>
                {selectedInvoice.invoice_no} ke items
              </h3>
              <button
                onClick={fillAll}
                style={{ padding: "7px 12px", background: "#e2e8f0", border: "none", borderRadius: 6, cursor: "pointer", fontWeight: 700, fontSize: 12 }}
              >
                Fill Full Return
              </button>
            </div>

            <div className="invoice-line-items-wrapper">
              <table className="invoice-line-items-table" style={{ width: "100%", borderCollapse: "collapse", marginBottom: 15 }}>
                <thead>
                  <tr style={{ background: "#f8fafc", textAlign: "left", fontSize: 13 }}>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd" }}>Item</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 90 }}>Sold Qty</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 100 }}>Already Returned</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 100 }}>Return Qty</th>
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 100 }}>Rate (₹)</th>
                    {gstEnabled && <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 80 }}>GST %</th>}
                    <th style={{ padding: 10, borderBottom: "1px solid #ddd", width: 120 }}>Return Value</th>
                  </tr>
                </thead>
                <tbody>
                  {originalLines.length === 0 ? (
                    <tr>
                      <td colSpan={gstEnabled ? 7 : 6} style={{ padding: 16, textAlign: "center", color: "#64748b" }}>
                        Is invoice me koi item nahi mila.
                      </td>
                    </tr>
                  ) : (
                    originalLines.map((line) => {
                      const qty = Math.min(line.available, Math.max(0, Number(returnQtys[line.key]) || 0));
                      const value = round2(qty * (Number(line.rate) || 0));
                      return (
                        <tr key={line.key}>
                          <td style={{ padding: 8 }}>
                            <strong>{line.item_name}</strong>
                            {line.inward_no ? (
                              <div style={{ fontSize: 11, color: "#64748b" }}>Inward: {line.inward_no}</div>
                            ) : null}
                          </td>
                          <td style={{ padding: 8 }}>{line.originalQty}</td>
                          <td style={{ padding: 8, color: line.returned > 0 ? "#dc2626" : "#64748b" }}>
                            {line.returned}
                          </td>
                          <td style={{ padding: 8 }}>
                            <input
                              type="number"
                              min={0}
                              max={line.available}
                              value={returnQtys[line.key] ?? ""}
                              onChange={(e) =>
                                setReturnQtys((prev) => ({ ...prev, [line.key]: e.target.value }))
                              }
                              onFocus={(e) => e.target.select()}
                              disabled={line.available <= 0}
                              style={{ width: "100%", padding: 8, border: "1px solid #ccc", borderRadius: 4, fontWeight: "bold" }}
                              placeholder="0"
                            />
                            <div style={{ fontSize: 10, color: "#64748b" }}>Max {line.available}</div>
                          </td>
                          <td style={{ padding: 8 }}>₹ {Number(line.rate || 0).toFixed(2)}</td>
                          {gstEnabled && <td style={{ padding: 8 }}>{Number(line.gst_percent || 0)}%</td>}
                          <td style={{ padding: 8, fontWeight: "bold" }}>{inr(value)}</td>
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
                <div><strong>Supply:</strong> {supplyType}{placeOfSupplyName ? ` • Place of Supply: ${placeOfSupplyName}` : ""}</div>
                {gstEnabled && (
                  <div style={{ marginTop: 6 }}>
                    <div>Taxable: {inr(taxableTotal)}</div>
                    {interState ? (
                      <div>IGST: {inr(igstTotal)}</div>
                    ) : (
                      <div>CGST: {inr(cgstTotal)} • SGST: {inr(sgstTotal)}</div>
                    )}
                    <div>Round Off: {inr(roundOffValue)}</div>
                  </div>
                )}
              </div>
              <div style={{ textAlign: "right" }}>
                <span style={{ fontSize: 11, color: "#64748b", fontWeight: "bold" }}>Total Credit / Refund</span>
                <div style={{ fontSize: 22, fontWeight: 800, color: "#b91c1c" }}>{inr(creditTotal)}</div>
              </div>
            </div>

            <button
              onClick={handleSaveReturn}
              disabled={saving || activeLines.length === 0}
              className="customer-primary-button"
              style={{ width: "100%", marginTop: 18, background: "#dc2626", justifyContent: "center", padding: 14, fontSize: 16 }}
            >
              {saving ? "Saving Credit Note..." : "Create Credit Note & Return Stock"}
            </button>
          </>
        )}
      </div>

      <div className="customers-table-card">
        <div className="customers-toolbar">
          <h2>Credit Notes / Sales Returns</h2>
        </div>
        <div className="customer-table-wrapper">
          <table className="customer-table">
            <thead>
              <tr style={{ background: "#f8fafc" }}>
                <th>Credit Note</th>
                <th>Date</th>
                <th>Customer</th>
                <th>Original Invoice</th>
                <th>GSTIN</th>
                <th style={{ textAlign: "right" }}>Credit Amount</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }}>Loading...</td></tr>
              ) : creditNoteRows.length === 0 ? (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }}>Abhi koi credit note nahi hai.</td></tr>
              ) : (
                creditNoteRows.map((cn) => {
                  const cust = customersById.get(Number(cn.customer_id));
                  return (
                    <tr key={cn.id}>
                      <td><strong>{cn.invoice_no}</strong></td>
                      <td>{fmtDate(cn.invoice_date)}</td>
                      <td>{cust?.business_name || cust?.customer_name || "—"}</td>
                      <td>{cn.original_invoice_no || "—"}</td>
                      <td>{cn.customer_gstin || cust?.gst_number || "—"}</td>
                      <td style={{ textAlign: "right" }}>
                        <strong style={{ color: "#b91c1c" }}>{inr(Number(cn.total_amount) || 0)}</strong>
                      </td>
                      <td style={{ display: "flex", gap: 6 }}>
                        <button
                          onClick={() => handlePrintCreditNote(cn)}
                          disabled={printingId === cn.id}
                          style={{ background: "#16a34a", color: "white", border: "none", padding: "6px 10px", borderRadius: 4, cursor: "pointer", fontWeight: "bold" }}
                        >
                          {printingId === cn.id ? "..." : "🖨️ Print"}
                        </button>
                        <button
                          onClick={() => handleDeleteCreditNote(cn)}
                          style={{ background: "#dc2626", color: "white", border: "none", padding: "6px 10px", borderRadius: 4, cursor: "pointer", fontWeight: "bold" }}
                        >
                          🗑️ Delete
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default SalesReturns;
