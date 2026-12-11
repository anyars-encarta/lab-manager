/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from "react";
import { useGetIdentity } from "@refinedev/core";
import {
  Building2,
  Check,
  ChevronsUpDown,
  ClipboardList,
  Download,
  Edit,
  FlaskConical,
  FileText,
  Eye,
  Loader2,
  Microscope,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  Power,
  UserCog,
  Users,
} from "lucide-react";
import { Breadcrumb } from "@/components/refine-ui/layout/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { openPaystackCheckout } from "@/lib/paystack-inline";
import { DataTablePagination } from "@/components/refine-ui/data-table/data-table-pagination";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { API_URL } from "@/providers/constants";

type Props = {
  section:
    | "patients"
    | "orders"
    | "investigations"
    | "facilities"
    | "users"
    | "reports"
    | "claims";
};

const titles = {
  patients: ["Patients", "Register and find patient records", Users],
  orders: [
    "Laboratory orders",
    "Create and track test requests",
    ClipboardList,
  ],
  investigations: [
    "Investigations",
    "Configure laboratory tests and parameters",
    Microscope,
  ],
  facilities: ["Facilities", "Manage laboratory facility details", Building2],
  users: ["User management", "Create accounts and assign roles", UserCog],
  reports: ["Reports", "Generate laboratory activity reports", FlaskConical],
  claims: ["NHIA claims", "Generate NHIA claim batches", ShieldCheck],
} as const;

export function LaboratoryWorkspace({ section }: Props) {
  const { data: identity } = useGetIdentity<{
    role?: "admin" | "frontdesk" | "account" | "technician" | "doctor";
    branches?: Array<{ id: string; name: string; code?: string }>;
  }>();
  const role = identity?.role;
  const canCreate =
    role === "admin" ||
    (section === "patients" && role === "frontdesk") ||
    (section === "orders" && role === "frontdesk") ||
    (section === "reports" && role === "doctor");
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [claimsMode, setClaimsMode] = useState<"generate" | "export">("generate");
  const [claimFrom, setClaimFrom] = useState("");
  const [claimTo, setClaimTo] = useState("");
  const [claimPage, setClaimPage] = useState(1);
  const [claimPageSize, setClaimPageSize] = useState(20);
  const [claimTotal, setClaimTotal] = useState(0);
  const [claimGrandTotal, setClaimGrandTotal] = useState("0.00");
  const [claimDetails, setClaimDetails] = useState<any>(null);
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState(20);
  const [orderTotal, setOrderTotal] = useState(0);
  const [saving, setSaving] = useState(false);
  const [orderActionLoading, setOrderActionLoading] = useState<Record<string, "payment" | "results" | "print" | "download" | "send">>({});
  const [message, setMessage] = useState("");
  const [facilities, setFacilities] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [activityBranchId, setActivityBranchId] = useState("");
  const [reportBranchId, setReportBranchId] = useState("");
  const [investigations, setInvestigations] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [clinicians, setClinicians] = useState<any[]>([]);
  const [clinicianDirectoryLoading, setClinicianDirectoryLoading] = useState(false);
  const clinicianDirectoryGeneration = useRef(0);
  const [clinicianId, setClinicianId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [submissionError, setSubmissionError] = useState("");
  const [editingUser, setEditingUser] = useState<any>(null);
  const [userRole, setUserRole] = useState<"admin" | "frontdesk" | "account" | "technician" | "doctor">("frontdesk");
  const [userBranchIds, setUserBranchIds] = useState<string[]>([]);
  const [userImage, setUserImage] = useState("");
  const [uploadingUserImage, setUploadingUserImage] = useState(false);
  const userUploadSession = useRef(0);
  const [paymentOrder, setPaymentOrder] = useState<any>(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDiscount, setPaymentDiscount] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paystackReference, setPaystackReference] = useState<{
    orderId: string;
    reference: string;
    method: string;
    chargedAmountMinor: number;
  } | null>(null);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const [resultOrder, setResultOrder] = useState<any>(null);
  const [resultDraft, setResultDraft] = useState<Record<string, {
    value: string;
    abnormalFlag?: "normal" | "high" | "low" | "critical";
    remarks: string;
  }>>({});
  const [resultComments, setResultComments] = useState<Record<string, string>>({});
  const [resultSaving, setResultSaving] = useState(false);
  const [resultError, setResultError] = useState("");
  const resultRequestGeneration = useRef(0);
  const resultDraftRef = useRef<Record<string, {
    value: string;
    abnormalFlag?: "normal" | "high" | "low" | "critical";
    remarks: string;
  }>>({});
  const resultCommentsRef = useRef<Record<string, string>>({});
  const requestGeneration = useRef(0);
  const [TitleIcon] = [titles[section][2]];
  useEffect(() => {
    resultDraftRef.current = resultDraft;
  }, [resultDraft]);
  useEffect(() => {
    resultCommentsRef.current = resultComments;
  }, [resultComments]);

  const load = async () => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setLoadError("");
    setRows([]);
    try {
      const paths: Record<Props["section"], string> = {
        patients: "/api/patients",
        orders: "/api/orders",
        investigations: "/api/investigations",
        facilities: "/api/facilities",
        users: "/api/users",
        reports: "/api/reports/summary",
        claims: "/api/nhia/claims/individual",
      };
      const query = section === "claims"
        ? `?${new URLSearchParams({
            page: String(claimPage),
            pageSize: String(claimPageSize),
            ...(claimFrom ? { from: claimFrom } : {}),
            ...(claimTo ? { to: claimTo } : {}),
          }).toString()}`
        : section === "orders"
        ? `?${new URLSearchParams({
            page: String(orderPage),
            pageSize: String(orderPageSize),
            ...(search.trim() ? { search: search.trim() } : {}),
          }).toString()}`
        : "";
      const response = await fetch(`${API_URL}${paths[section]}${query}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error(`Request failed (${response.status})`);
      const data = await response.json();
      if (generation !== requestGeneration.current) return;
      if (section === "claims" && data && !Array.isArray(data)) {
        setRows(Array.isArray(data.data) ? data.data : []);
        setClaimTotal(Number(data.total || 0));
        setClaimGrandTotal(String(data.grandTotal || "0.00"));
      } else if (section === "orders" && data && !Array.isArray(data)) {
        setRows(Array.isArray(data.data) ? data.data : []);
        setOrderTotal(Number(data.total || 0));
      } else {
        setRows(
          (Array.isArray(data) ? data : data ? [data] : []).filter(
            (row: any) =>
              section !== "users" ||
              String(row?.email || "").toLowerCase() !== "admin@encarta.local",
          ),
        );
      }
      if (section !== "facilities") {
        try {
          const lookupResponse = await fetch(`${API_URL}/api/facilities`, {
            credentials: "include",
          });
          if (!lookupResponse.ok) throw new Error("Unable to load facilities");
          const facilitiesData = await lookupResponse.json();
          if (generation === requestGeneration.current)
            setFacilities(Array.isArray(facilitiesData) ? facilitiesData : []);
        } catch (error) {
          if (generation === requestGeneration.current)
            setLoadError(
              error instanceof Error
                ? error.message
                : "Unable to load lookup data",
            );
        }
        if (["users", "orders", "reports", "patients"].includes(section)) {
          try {
            const branchResponse = await fetch(`${API_URL}/api/branches`, {
              credentials: "include",
            });
            if (!branchResponse.ok) throw new Error("Unable to load branches");
            const branchData = await branchResponse.json();
            if (generation === requestGeneration.current) {
              setBranches(Array.isArray(branchData) ? branchData : []);
            }
          } catch (error) {
            if (generation === requestGeneration.current) {
              setLoadError(
                error instanceof Error ? error.message : "Unable to load branches",
              );
            }
          }
        }
      }
      if (section === "orders") {
        try {
          const [investigationResponse, patientResponse] = await Promise.all([
            (async () => {
              const investigations: any[] = [];
              let page = 1;
              while (true) {
                const response = await fetch(
                  `${API_URL}/api/investigations?page=${page}&pageSize=100`,
                  { credentials: "include" },
                );
                if (!response.ok)
                  throw new Error("Unable to load investigations");
                const payload = await response.json();
                const rows = Array.isArray(payload.data)
                  ? payload.data
                  : Array.isArray(payload)
                  ? payload
                  : [];
                investigations.push(...rows);
                if (
                  rows.length === 0 ||
                  investigations.length >=
                    Number(payload.total || investigations.length)
                )
                  break;
                page += 1;
              }
              return investigations;
            })(),
            fetch(`${API_URL}/api/patients`, { credentials: "include" }),
          ]);
          if (!patientResponse.ok) throw new Error("Unable to load patients");
          const [investigationsData, patientsData] = await Promise.all([
            investigationResponse,
            patientResponse.json(),
          ]);
          if (generation === requestGeneration.current) {
            setInvestigations(
              Array.isArray(investigationsData) ? investigationsData : [],
            );
            setPatients(Array.isArray(patientsData) ? patientsData : []);
          }
        } catch (error) {
          if (generation === requestGeneration.current)
            setLoadError(
              error instanceof Error
                ? error.message
                : "Unable to load lookup data",
            );
        }
      }
    } catch (error) {
      if (generation === requestGeneration.current) {
        setRows([]);
        setLoadError(
          error instanceof Error ? error.message : "Unable to load records",
        );
      }
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }
  };

  const invalidateUserUploadSession = () => {
    userUploadSession.current += 1;
    setUploadingUserImage(false);
  };

  const loadClinicianDirectory = async () => {
    if (section !== "orders") return;
    const generation = ++clinicianDirectoryGeneration.current;
    setClinicianDirectoryLoading(true);
    try {
      const clinicians: any[] = [];
      let page = 1;
      while (true) {
        const response = await fetch(
          `${API_URL}/api/clinicians?page=${page}&pageSize=100`,
          { credentials: "include" },
        );
        if (!response.ok) throw new Error("Unable to load clinicians");
        const payload = await response.json();
        const rows = Array.isArray(payload.data)
          ? payload.data
          : Array.isArray(payload)
            ? payload
            : [];
        const seen = new Set(clinicians.map((item) => item.id));
        for (const row of rows) {
          if (!seen.has(row.id)) clinicians.push(row);
        }
        if (rows.length === 0 || clinicians.length >= Number(payload.total || clinicians.length)) break;
        page += 1;
      }
      if (generation === clinicianDirectoryGeneration.current) {
        setClinicians(clinicians.filter((clinician) => clinician.active));
      }
    } catch (error) {
      if (generation === clinicianDirectoryGeneration.current) {
        setClinicians([]);
        setLoadError(error instanceof Error ? error.message : "Unable to load clinicians");
      }
    } finally {
      if (generation === clinicianDirectoryGeneration.current) {
        setClinicianDirectoryLoading(false);
      }
    }
  };

  useEffect(() => {
    void loadClinicianDirectory();
  }, [section]);

  useEffect(() => {
    invalidateUserUploadSession();
    setRows([]);
    setLoadError("");
    setSubmissionError("");
    setEditingUser(null);
    setUserRole("frontdesk");
    setUserBranchIds([]);
    setActivityBranchId("");
    setReportBranchId("");
    setUserImage("");
    setSearch("");
    void load();
  }, [section]);

  useEffect(() => {
    if (section === "claims") void load();
  }, [section, claimPage, claimPageSize, claimFrom, claimTo]);

  useEffect(() => {
    if (section === "orders") void load();
  }, [section, orderPage, orderPageSize]);
  useEffect(() => {
    if (section === "orders") {
      setOrderPage(1);
      void load();
    }
  }, [search]);

  const uploadUserImage = async (file: File) => {
    if (!["image/png", "image/jpeg"].includes(file.type)) {
      toast.error("Please select a PNG or JPEG image");
      return;
    }
    const session = ++userUploadSession.current;
    setUploadingUserImage(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Unable to read image"));
        reader.readAsDataURL(file);
      });
      if (session !== userUploadSession.current) return;
      const response = await fetch(`${API_URL}/api/users/image`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl, fileName: file.name }),
      });
      if (session !== userUploadSession.current) return;
      const result = await response.json().catch(() => null);
      if (session !== userUploadSession.current) return;
      if (!response.ok || !result?.secureUrl) {
        throw new Error(result?.error || "Unable to upload image");
      }
      setUserImage(result.secureUrl);
      toast.success("Image uploaded");
    } catch (error) {
      if (session === userUploadSession.current) {
        toast.error(error instanceof Error ? error.message : "Unable to upload image");
      }
    } finally {
      if (session === userUploadSession.current) {
        setUploadingUserImage(false);
      }
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (section === "users" && uploadingUserImage) {
      toast.error("Please wait for the image upload to finish");
      return;
    }
    setSaving(true);
    setMessage("");
    setSubmissionError("");
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    if (section === "orders" && !clinicianId) {
      setSaving(false);
      setSubmissionError("Select the referring clinician.");
      return;
    }
    const pathMap: Partial<Record<Props["section"], string>> = {
      patients: "/api/patients",
      investigations: "/api/investigations",
      facilities: "/api/facilities",
      users: "/api/users",
    };
    let reportGeneration: number | null = null;
    try {
      if (section === "orders") {
        if (!activityBranchId) {
          throw new Error("Select a branch");
        }
        const selected = String(values.investigationIds).split(",");
        const payload = {
          branchId: activityBranchId,
          facilityId: values.facilityId,
          patientId: values.patientId,
          clinicianId,
          claimCheckCode: values.claimCheckCode,
          investigationIds: selected,
        };
        const response = await fetch(`${API_URL}/api/orders`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok)
          throw new Error(
            (await response.json()).error || "Unable to create order",
          );
        toast.success("Laboratory request created", {
          description: "The investigation request and charges were saved.",
        });
        setClinicianId("");
      } else if (section === "reports") {
        reportGeneration = ++requestGeneration.current;
        setLoading(true);
        setLoadError("");
        const branchQuery = reportBranchId ? `&branchId=${encodeURIComponent(reportBranchId)}` : "";
        const response = await fetch(
          `${API_URL}/api/reports/summary?from=${values.from}&to=${values.to}${branchQuery}`,
          { credentials: "include" },
        );
        if (!response.ok) throw new Error("Unable to generate report");
        const report = await response.json();
        if (reportGeneration === requestGeneration.current) {
          setRows([report]);
          setLoading(false);
          setMessage("Report generated successfully");
          toast.success("Laboratory report generated", {
            description: "The selected reporting period is ready.",
          });
          setDialogOpen(false);
        }
        return;
      } else if (section === "claims") {
        if (claimsMode === "export") {
          const params = new URLSearchParams({
            from: String(values.from),
            to: String(values.to),
          });
          const response = await fetch(`${API_URL}/api/nhia/claims/export?${params}`, {
            credentials: "include",
          });
          if (!response.ok) {
            throw new Error((await response.json()).error || "Unable to export NHIA claims");
          }
          const blob = await response.blob();
          const downloadUrl = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = downloadUrl;
          anchor.download = `nhia-claims-${values.from}-${values.to}.xml`;
          document.body.appendChild(anchor);
          anchor.click();
          anchor.remove();
          URL.revokeObjectURL(downloadUrl);
          toast.success("NHIA claims exported", {
            description: "The XML file was downloaded.",
          });
          setDialogOpen(false);
          return;
        }
        const response = await fetch(`${API_URL}/api/nhia/claims`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            claimPeriodStart: new Date(
              `${values.from}T00:00:00Z`,
            ).toISOString(),
            claimPeriodEnd: (() => {
              const end = new Date(`${values.to}T00:00:00Z`);
              end.setUTCDate(end.getUTCDate() + 1);
              return end.toISOString();
            })(),
          }),
        });
        if (!response.ok)
          throw new Error(
            (await response.json()).error || "Unable to generate claim",
          );
        toast.success("NHIA claim generated", {
          description: "The claim was created for the selected period.",
        });
      } else {
        const path = pathMap[section];
        if (!path) return;
        let payload: Record<string, unknown> = values;
        if (section === "users") {
          const selectedBranchIds = String(values.branchIds || "")
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean);
          if (values.role !== "admin" && selectedBranchIds.length === 0) {
            throw new Error("Non-admin users must be assigned to at least one branch");
          }
          payload = editingUser
            ? {
                name: values.name,
                email: values.email,
                role: values.role,
                image: userImage || null,
                branchIds: selectedBranchIds,
              }
            : {
                name: values.name,
                email: values.email,
                password: values.password,
                role: values.role,
                image: userImage || null,
                branchIds: selectedBranchIds,
              };
        }
        if (section === "patients") {
          if (!activityBranchId) {
            throw new Error("Select a branch");
          }
          payload = {
            ...values,
            branchId: activityBranchId,
            dateOfBirth: values.dateOfBirth
              ? new Date(`${values.dateOfBirth}T00:00:00Z`).toISOString()
              : undefined,
          };
        }
        if (section === "investigations")
          payload = {
            ...values,
            coveredTariff: Number(values.coveredTariff || 0),
            uncoveredTariff: Number(values.uncoveredTariff || 0),
            topUp: Number(values.topUp || 0),
          };
        const requestPath = editingUser ? `${path}/${editingUser.id}` : path;
        const response = await fetch(`${API_URL}${requestPath}`, {
          method: editingUser ? "PATCH" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok)
          throw new Error(
            (await response.json()).error || "Unable to save record",
          );
        toast.success(
          section === "users"
            ? editingUser ? "User account updated" : "User account created"
            : "Setup record saved",
          {
            description:
              section === "users"
                ? editingUser
                  ? "The account details, role, and image were saved."
                  : "The new account and role were saved."
                : "The setup information was saved successfully.",
          },
        );
      }
      setMessage("Saved successfully");
      if (section === "users") {
        setEditingUser(null);
        invalidateUserUploadSession();
      }
      setDialogOpen(false);
      await load();
    } catch (error) {
      toast.error("Unable to complete operation", {
        description:
          error instanceof Error
            ? error.message
            : "An unexpected error occurred.",
      });
      if (
        reportGeneration === null ||
        reportGeneration === requestGeneration.current
      ) {
        setSubmissionError(
          error instanceof Error ? error.message : "Unable to save record",
        );
      }
      if (
        reportGeneration !== null &&
        reportGeneration === requestGeneration.current
      ) {
        setLoading(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const openPayment = async (order: any) => {
    const toMinorUnits = (value: unknown) =>
      Math.round(Number(value || 0) * 100);
    const storageKey = "lab-manager:paystack-charge";
    const readStoredPaystackReference = () => {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
          orderId?: string;
          reference?: string;
          method?: string;
          chargedAmountMinor?: number;
        };
        if (
          parsed &&
          typeof parsed.orderId === "string" &&
          typeof parsed.reference === "string" &&
          typeof parsed.method === "string" &&
          Number.isFinite(parsed.chargedAmountMinor)
        ) {
          return {
            orderId: parsed.orderId,
            reference: parsed.reference,
            method: parsed.method,
            chargedAmountMinor: Number(parsed.chargedAmountMinor),
          };
        }
      } catch {
        // Ignore invalid persisted checkout state.
      }
      return null;
    };
    setOrderActionLoading((current) => ({ ...current, [order.id]: "payment" }));
    const outstanding = Math.max(
      0,
      Number(order.totalAmount || 0) - Number(order.paidAmount || 0),
    );
    let detailedOrder = order;
    try {
      const response = await fetch(`${API_URL}/api/orders/${order.id}`, {
        credentials: "include",
      });
      if (response.ok) detailedOrder = await response.json();
    } catch {
      // The list row already contains the balance needed for payment entry.
    }
    setPaymentOrder(detailedOrder);
    setPaymentMethod("cash");
    setPaymentAmount(outstanding.toFixed(2));
    setPaymentDiscount("0");
    setPaymentReference("");
    const storedReference = readStoredPaystackReference();
    const outstandingMinor = Math.max(
      0,
      toMinorUnits(detailedOrder.totalAmount) - toMinorUnits(detailedOrder.paidAmount),
    );
    if (
      storedReference &&
      storedReference.orderId === detailedOrder.id &&
      storedReference.method === "mobile_money" &&
      storedReference.chargedAmountMinor > 0 &&
      storedReference.chargedAmountMinor <= outstandingMinor
    ) {
      setPaystackReference(storedReference);
      setPaymentMethod("mobile_money");
      setPaymentAmount((storedReference.chargedAmountMinor / 100).toFixed(2));
    } else {
      setPaystackReference(null);
    }
    setPaymentError("");
    setOrderActionLoading((current) => {
      if (current[order.id] !== "payment") return current;
      const next = { ...current };
      delete next[order.id];
      return next;
    });
  };

  const recordPayment = async (
    reference?: string,
    settledChargeReference?: string,
  ) => {
    if (!paymentOrder) return;
    const amount = Number(paymentAmount);
    const discountAmount = Number(paymentDiscount || "0");
    const toMinorUnits = (value: unknown) =>
      Math.round(Number(value || 0) * 100);
    const outstandingMinor = Math.max(
      0,
      toMinorUnits(paymentOrder.totalAmount) - toMinorUnits(paymentOrder.paidAmount),
    );
    const amountMinor = toMinorUnits(amount);
    const discountMinor = toMinorUnits(discountAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      setPaymentError("Enter a valid payment amount.");
      return;
    }
    if (!Number.isFinite(discountAmount) || discountAmount < 0) {
      setPaymentError("Enter a valid discount amount.");
      return;
    }
    if (amount <= 0 && discountAmount <= 0) {
      setPaymentError("Enter a payment amount or discount amount.");
      return;
    }
    if (amountMinor + discountMinor > outstandingMinor) {
      setPaymentError("Payment and discount exceed outstanding balance.");
      return;
    }
    setPaymentSaving(true);
    setPaymentError("");
    try {
      const response = await fetch(
        `${API_URL}/api/orders/${paymentOrder.id}/payments`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount,
            discountAmount,
            method: paymentMethod,
            reference: reference || paymentReference || undefined,
          }),
        },
      );
      const payment = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payment?.error || "Unable to receive payment");
      const appliedReference = reference || paymentReference || "";
      const settledReference = (settledChargeReference || "").trim();
      const storageKey = "lab-manager:paystack-charge";
      if (settledReference && paymentMethod === "mobile_money") {
        try {
          const raw = window.localStorage.getItem(storageKey);
          if (raw) {
            const stored = JSON.parse(raw) as {
              orderId?: string;
              reference?: string;
              method?: string;
              chargedAmountMinor?: number;
            };
            const isMatchingStoredCharge =
              stored?.orderId === paymentOrder.id &&
              stored?.method === paymentMethod &&
              stored?.reference === settledReference &&
              Number(stored?.chargedAmountMinor) === amountMinor;
            if (isMatchingStoredCharge) {
              window.localStorage.removeItem(storageKey);
            }
          }
        } catch {
          // Keep the successful payment flow even if storage cleanup fails.
        }
      }
      if (
        settledReference &&
        paystackReference &&
        paystackReference.orderId === paymentOrder.id &&
        paystackReference.method === paymentMethod &&
        paystackReference.reference === settledReference &&
        paystackReference.chargedAmountMinor === amountMinor
      ) {
        setPaystackReference(null);
      }
      toast.success("Payment received", {
        description: appliedReference
          ? `Receipt ${payment.receiptNumber} was created for reference ${appliedReference}.`
          : `Receipt ${payment.receiptNumber} was created.`,
      });
      setPaymentOrder(null);
      await load();

      try {
        const receiptResponse = await fetch(
          `${API_URL}/api/payments/${payment.id}/receipt`,
          { credentials: "include" },
        );
        if (!receiptResponse.ok) throw new Error("Receipt request failed");
        const blob = await receiptResponse.blob();
        const receiptUrl = URL.createObjectURL(blob);
        window.open(receiptUrl, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(receiptUrl), 60_000);
      } catch {
        toast.error("Payment received", {
          description: "The receipt could not be opened.",
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to receive payment";
      setPaymentError(message);
      toast.error("Payment not recorded", { description: message });
    } finally {
      setPaymentSaving(false);
    }
  };

  const startPayment = async () => {
    if (!paymentOrder) return;
    if (paymentMethod !== "mobile_money") {
      await recordPayment();
      return;
    }
    const toMinorUnits = (value: unknown) =>
      Math.round(Number(value || 0) * 100);
    const amount = Number(paymentAmount);
    const discountAmount = Number(paymentDiscount || "0");
    const amountMinor = toMinorUnits(amount);
    const discountMinor = toMinorUnits(discountAmount);
    const outstandingMinor = Math.max(
      0,
      toMinorUnits(paymentOrder.totalAmount) - toMinorUnits(paymentOrder.paidAmount),
    );
    if (paystackReference &&
      paystackReference.orderId === paymentOrder.id &&
      paystackReference.method === paymentMethod &&
      paystackReference.chargedAmountMinor === amountMinor &&
      amountMinor + discountMinor <= outstandingMinor) {
      await recordPayment(paystackReference.reference, paystackReference.reference);
      return;
    }
    try {
      if (!Number.isFinite(amount) || amount <= 0) {
        setPaymentError("Enter a valid mobile money payment amount.");
        return;
      }
      if (!Number.isFinite(discountAmount) || discountAmount < 0) {
        setPaymentError("Enter a valid discount amount.");
        return;
      }
      if (amountMinor + discountMinor > outstandingMinor) {
        setPaymentError("Payment and discount exceed outstanding balance.");
        return;
      }
      const configResponse = await fetch(
        `${API_URL}/api/payments/paystack/config`,
        { credentials: "include" },
      );
      const config = await configResponse.json();
      if (!configResponse.ok || !config.publicKey)
        throw new Error("Paystack public key is not configured");
      const patientName = `${paymentOrder.patient?.firstName || ""} ${
        paymentOrder.patient?.lastName || ""
      }`.trim();
      await openPaystackCheckout({
        key: config.publicKey,
        email: paymentOrder.patient?.email || "patient@lab.local",
        amount,
        currency: "GHS",
        reference: `LAB-${paymentOrder.orderNumber}-${crypto
          .randomUUID()
          .slice(0, 8)}`,
        firstname: paymentOrder.patient?.firstName,
        lastname: paymentOrder.patient?.lastName,
        phone: paymentOrder.patient?.phone,
        metadata: { orderId: paymentOrder.id, patientName },
        onSuccess: (response) => {
          const reference =
            response.reference ||
            response.trxref ||
            response.trans ||
            response.transaction;
          if (!reference) {
            setPaymentError("Paystack returned no payment reference.");
            return;
          }
          const retainedReference = String(reference);
          const retainedCharge = {
            orderId: paymentOrder.id,
            reference: retainedReference,
            method: paymentMethod,
            chargedAmountMinor: amountMinor,
          };
          try {
            window.localStorage.setItem("lab-manager:paystack-charge", JSON.stringify(retainedCharge));
          } catch {
            // Keep in-memory charge recovery when persistent storage is unavailable.
          }
          setPaystackReference(retainedCharge);
          void recordPayment(retainedReference, retainedReference);
        },
        onClose: () => toast.info("Paystack checkout closed"),
      });
    } catch (error) {
      setPaymentError(
        error instanceof Error ? error.message : "Unable to open Paystack",
      );
    }
  };

  const openResults = async (order: any, preserveUnsaved = false) => {
    const generation = ++resultRequestGeneration.current;
    const ownsResultsLoading = !preserveUnsaved;
    if (ownsResultsLoading) {
      setOrderActionLoading((current) => ({ ...current, [order.id]: "results" }));
    }
    setResultError("");
    if (ownsResultsLoading) {
      setResultDraft({});
      setResultComments({});
      resultDraftRef.current = {};
      resultCommentsRef.current = {};
      setResultOrder(null);
    }
    try {
      const response = await fetch(`${API_URL}/api/orders/${order.id}`, {
        credentials: "include",
      });
      const detailed = await response.json().catch(() => null);
      if (generation !== resultRequestGeneration.current) return;
      if (!response.ok) throw new Error(detailed?.error || "Unable to load laboratory order");
      const draft: typeof resultDraft = {};
      const commentsDraft: Record<string, string> = {};
      for (const item of detailed.items || []) {
        const persistedComment = item.resultComment || "";
        commentsDraft[item.id] = preserveUnsaved
          ? resultCommentsRef.current[item.id] ?? persistedComment
          : persistedComment;
        for (const parameter of item.parameters || []) {
          const existing = (item.results || []).find(
            (result: any) => result.parameterId === parameter.id,
          );
          const persistedDraft = {
            value: existing?.value || "",
            abnormalFlag: existing?.abnormalFlag || undefined,
            remarks: existing?.remarks || "",
          };
          const key = `${item.id}:${parameter.id}`;
          draft[key] = preserveUnsaved
            ? resultDraftRef.current[key] || persistedDraft
            : persistedDraft;
        }
      }
      resultDraftRef.current = draft;
      resultCommentsRef.current = commentsDraft;
      setResultDraft(draft);
      setResultComments(commentsDraft);
      setResultOrder(detailed);
    } catch (error) {
      if (generation === resultRequestGeneration.current) {
        toast.error(error instanceof Error ? error.message : "Unable to open result capture");
      }
    } finally {
      if (ownsResultsLoading && generation === resultRequestGeneration.current) {
        setOrderActionLoading((current) => {
          if (current[order.id] !== "results") return current;
          const next = { ...current };
          delete next[order.id];
          return next;
        });
      }
    }
  };

  const saveResults = async (item: any) => {
    setResultSaving(true);
    setResultError("");
    try {
      const activeParameters = (item.parameters || [])
        .filter((parameter: any) => parameter.active);
      const results = activeParameters
        .map((parameter: any) => ({
          parameterId: parameter.id,
          value: resultDraft[`${item.id}:${parameter.id}`]?.value || "",
          remarks: resultDraft[`${item.id}:${parameter.id}`]?.remarks || "",
        }));
      if (activeParameters.length > 0 && results.some((result: any) => !result.value.trim())) {
        throw new Error("Enter a value for every active parameter");
      }
      const response = await fetch(
        `${API_URL}/api/orders/${resultOrder.id}/items/${item.id}/results`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            results,
            investigationComment: resultComments[item.id] || "",
          }),
        },
      );
      const saved = await response.json().catch(() => null);
      if (!response.ok) throw new Error(saved?.error || "Unable to save results");
      toast.success("Results saved", {
        description: `${item.investigation?.name || "Investigation"} results were captured.`,
      });
      await openResults(resultOrder, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to save results";
      setResultError(message);
      toast.error("Result capture failed", { description: message });
    } finally {
      setResultSaving(false);
    }
  };

  const completeResultOrder = async () => {
    if (!resultOrder) return;
    const dirtyDraft = (resultOrder.items || []).some((item: any) =>
      (item.parameters || []).filter((parameter: any) => parameter.active).some((parameter: any) => {
        const key = `${item.id}:${parameter.id}`;
        const draft = resultDraftRef.current[key];
        const persisted = (item.results || []).find(
          (result: any) => result.parameterId === parameter.id,
        );
        return !draft ||
          draft.value.trim() !== (persisted?.value || "").trim() ||
          draft.remarks !== (persisted?.remarks || "");
      }),
    );
    const dirtyComments = (resultOrder.items || []).some((item: any) =>
      (resultCommentsRef.current[item.id] || "").trim() !== (item.resultComment || "").trim(),
    );
    if (dirtyDraft || dirtyComments) {
      const message = "Save or revert all changed results before completing the report.";
      setResultError(message);
      toast.error("Unsaved result changes", { description: message });
      return;
    }
    setResultSaving(true);
    setResultError("");
    try {
      const response = await fetch(`${API_URL}/api/orders/${resultOrder.id}/complete`, {
        method: "POST",
        credentials: "include",
      });
      const completed = await response.json().catch(() => null);
      if (!response.ok) throw new Error(completed?.error || "Unable to complete report");
      toast.success("Report completed");
      ++resultRequestGeneration.current;
      resultDraftRef.current = {};
      resultCommentsRef.current = {};
      setResultDraft({});
      setResultComments({});
      setResultOrder(null);
      await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to complete report";
      setResultError(message);
      toast.error("Report could not be completed", { description: message });
    } finally {
      setResultSaving(false);
    }
  };

  const exportFilteredClaims = async () => {
    try {
      const params = new URLSearchParams();
      if (claimFrom) params.set("from", claimFrom);
      if (claimTo) params.set("to", claimTo);
      const response = await fetch(`${API_URL}/api/nhia/claims/export?${params}`, {
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error((await response.json()).error || "Unable to export claims");
      }
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = `nhia-claims-${claimFrom || "all"}-${claimTo || "dates"}.xml`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(downloadUrl);
      toast.success("NHIA claims exported");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to export claims");
    }
  };

  const exportIndividualClaim = async (claim: any) => {
    try {
      const response = await fetch(`${API_URL}/api/nhia/claims/individual/${claim.id}/export`, {
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error((await response.json()).error || "Unable to export claim");
      }
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = `${claim.claimId}.xml`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(downloadUrl);
      toast.success("NHIA claim exported");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to export claim");
    }
  };

  const openLaboratoryReport = async (order: any, download = false) => {
    const action = download ? "download" : "print";
    setOrderActionLoading((current) => ({ ...current, [order.id]: action }));
    try {
      const response = await fetch(`${API_URL}/api/orders/${order.id}/report`, {
        credentials: "include",
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error || "Unable to open laboratory report");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      if (download) {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${order.orderNumber}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to open laboratory report");
    } finally {
      setOrderActionLoading((current) => {
        const next = { ...current };
        delete next[order.id];
        return next;
      });
    }
  };

  const sendLaboratoryReport = async (order: any) => {
    setOrderActionLoading((current) => ({ ...current, [order.id]: "send" }));
    try {
      const response = await fetch(`${API_URL}/api/orders/${order.id}/send-report`, {
        method: "POST",
        credentials: "include",
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Unable to send laboratory report");
      toast.success("Laboratory report sent", {
        description: `The report was emailed to ${body.email || "the selected clinician"}.`,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to send laboratory report");
    } finally {
      setOrderActionLoading((current) => {
        const next = { ...current };
        delete next[order.id];
        return next;
      });
    }
  };

  const filtered =
    section === "orders"
      ? rows
      : rows.filter((row) =>
          JSON.stringify(row).toLowerCase().includes(search.toLowerCase()),
        );
  const [title, description] = titles[section];

  return (
    <div className="space-y-5 pb-8">
      <Breadcrumb />
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="animate-in fade-in slide-in-from-bottom-2 duration-400">
          <p className="text-sm font-medium text-blue-600">
            Laboratory operations
          </p>
          <h1 className="mt-1 flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <TitleIcon className="h-7 w-7" />
            {title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        {canCreate &&
          [
            "patients",
            "orders",
            "investigations",
            "facilities",
            "users",
            "reports",
            "claims",
          ].includes(section) && (
            <Dialog open={dialogOpen} onOpenChange={(open) => {
              setDialogOpen(open);
              if (!open) {
                invalidateUserUploadSession();
                setEditingUser(null);
                setUserRole("frontdesk");
                setUserBranchIds([]);
                setActivityBranchId("");
                setReportBranchId("");
                setUserImage("");
              }
            }}>
              <DialogTrigger asChild>
                <Button className="gap-2 cursor-pointer" onClick={() => {
                  invalidateUserUploadSession();
                  setEditingUser(null);
                  setUserRole("frontdesk");
                  setUserBranchIds([]);
                  setActivityBranchId("");
                  setReportBranchId("");
                  setUserImage("");
                  if (section === "orders") setClinicianId("");
                  if (section === "claims") setClaimsMode("generate");
                }}>
                  <Plus className="h-4 w-4" />
                  {section === "claims"
                    ? "Generate claim"
                    : section === "reports"
                    ? "Generate report"
                    : `New ${
                        section === "investigations"
                          ? "investigation"
                          : section === "users"
                          ? "user"
                          : section === "facilities"
                          ? "facility"
                          : section.slice(0, -1)
                      }`}
                </Button>
              </DialogTrigger>
              <DialogContent 
              className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
              onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
              >
                <form onSubmit={submit}>
                  <DialogHeader>
                    <DialogTitle>
                      {section === "claims"
                        ? claimsMode === "export"
                          ? "Export NHIA claims"
                          : "Generate NHIA claim"
                        : section === "reports"
                        ? "Generate laboratory report"
                        : editingUser
                        ? "Edit user"
                        : `Create ${
                            section === "investigations"
                              ? "investigation"
                              : section === "users"
                              ? "user"
                              : section === "facilities"
                              ? "facility"
                              : section.slice(0, -1)
                          }`}
                    </DialogTitle>
                    <DialogDescription>
                      Complete the information below.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-4 py-5">
                    {section === "patients" && (
                      <>
                        <BranchScopeField
                          branches={role === "admin" ? branches : (identity?.branches || branches)}
                          value={activityBranchId}
                          onChange={setActivityBranchId}
                          required
                        />
                        <FacilityField facilities={facilities} />
                        <div className="grid grid-cols-2 gap-3">
                          <Field name="firstName" label="First name" required />
                          <Field name="lastName" label="Last name" required />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <Field name="phone" label="Phone" />
                          <Field name="gender" label="Gender" />
                        </div>
                        <Field name="dateOfBirth" label="Date of birth" type="date" />
                        <Field name="nhisNumber" label="NHIS number" />
                      </>
                    )}
                    {section === "users" && (
                      <>
                        <div className="flex items-center gap-4">
                          <Avatar className="h-16 w-16">
                            {userImage && <AvatarImage src={userImage} alt={editingUser?.name || "User"} />}
                            <AvatarFallback>{(editingUser?.name || "U").split(" ").slice(0, 2).map((part: string) => part[0]).join("").toUpperCase()}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1 space-y-2">
                            <Label htmlFor="userImage">Profile image</Label>
                            <Input
                              id="userImage"
                              type="file"
                              accept="image/png,image/jpeg"
                              disabled={uploadingUserImage}
                              className="cursor-pointer"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                if (file) void uploadUserImage(file);
                                event.target.value = "";
                              }}
                            />
                            <p className="text-xs text-muted-foreground">PNG or JPEG · Maximum 5 MB</p>
                          </div>
                        </div>
                        <Field name="name" label="Full name" required defaultValue={editingUser?.name} />
                        <Field
                          name="email"
                          label="Email"
                          type="email"
                          required
                          defaultValue={editingUser?.email}
                        />
                        {!editingUser && (
                          <Field
                            name="password"
                            label="Password"
                            type="password"
                            required
                          />
                        )}
                        <RoleField
                          value={userRole}
                          onValueChange={(value) => setUserRole(value)}
                        />
                        <BranchAssignmentField
                          branches={branches}
                          role={userRole}
                          value={userBranchIds}
                          onChange={setUserBranchIds}
                          disabled={false}
                        />
                      </>
                    )}
                    {section === "facilities" && (
                      <>
                        <Field name="name" label="Facility name" required />
                        <Field name="code" label="Facility code" />
                        <Field name="address" label="Address" />
                        <Field name="phone" label="Phone" />
                        <Field
                          name="nhiaFacilityCode"
                          label="NHIA facility code"
                        />
                      </>
                    )}
                    {section === "investigations" && (
                      <>
                        <Field name="gdrgCode" label="G-DRG code" />
                        <Field
                          name="name"
                          label="Investigation name"
                          required
                        />
                        <Field name="specimenType" label="Specimen type" />
                        <div className="grid grid-cols-3 gap-3">
                          <Field
                            name="coveredTariff"
                            label="Covered tariff"
                            type="number"
                            step="0.01"
                          />
                          <Field
                            name="topUp"
                            label="Top-up"
                            type="number"
                            step="0.01"
                          />
                          <Field
                            name="uncoveredTariff"
                            label="Uncovered tariff"
                            type="number"
                            step="0.01"
                          />
                        </div>
                      </>
                    )}
                    {section === "orders" && (
                      <>
                        <BranchScopeField
                          branches={role === "admin" ? branches : (identity?.branches || branches)}
                          value={activityBranchId}
                          onChange={setActivityBranchId}
                          required
                        />
                        <FacilityField facilities={facilities} />
                        <PatientField patients={patients} />
                        <WorkspaceClinicianSelect
                          clinicians={clinicians}
                          loading={clinicianDirectoryLoading}
                          value={clinicianId}
                          onChange={setClinicianId}
                        />
                        <Field name="claimCheckCode" label="Claims Check Code (CCC)" />
                        <InvestigationField investigations={investigations} />
                      </>
                    )}
                    {section === "reports" && (
                      <>
                        <BranchScopeField
                          branches={role === "admin" ? branches : (identity?.branches || branches)}
                          value={reportBranchId}
                          onChange={setReportBranchId}
                          allowAll={role === "admin"}
                        />
                        <FacilityField facilities={facilities} />
                        <div className="grid grid-cols-2 gap-3">
                          <Field
                            name="from"
                            label="From"
                            type="date"
                            required
                          />
                          <Field name="to" label="To" type="date" required />
                        </div>
                      </>
                    )}
                    {section === "claims" && (
                      <div className="grid grid-cols-2 gap-3">
                        <Field
                          name="from"
                          label="From"
                          type="date"
                          required
                        />
                        <Field name="to" label="To" type="date" required />
                      </div>
                    )}
                  </div>
                  {submissionError && (
                    <p className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      {submissionError}
                    </p>
                  )}
                  <DialogFooter>
                    <Button
                      type="button"
                      variant="outline"
                      className="cursor-pointer"
                      onClick={() => {
                        invalidateUserUploadSession();
                        setDialogOpen(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={saving || (section === "users" && uploadingUserImage)} className="cursor-pointer">
                      {section === "users" && uploadingUserImage
                        ? "Uploading..."
                        : saving
                          ? "Saving..."
                          : section === "claims" && claimsMode === "export"
                            ? "Export XML"
                            : "Save"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )}
      </section>

      {loadError && (
        <div className="flex items-center justify-between rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" className="cursor-pointer" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {message && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm">
          {message}
        </p>
      )}

      {section === "reports" ? (
        <ReportView row={rows[0]} />
      ) : (
        <Card className="animate-in fade-in slide-in-from-bottom-2 duration-500">
          <CardHeader className="border-b">
            <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Records</CardTitle>
                <CardDescription>
                  {section === "claims"
                    ? `${claimTotal} record(s) · Grand Total: GH₵ ${Number(claimGrandTotal).toFixed(2)}`
                    : section === "orders"
                    ? `${orderTotal} record(s)`
                    : `${filtered.length} record(s)`}
                </CardDescription>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {section === "claims" && role === "admin" && (
                  <>
                    <div className="flex items-center gap-2">
                      <Label className="whitespace-nowrap">From</Label>
                      <Input
                        type="date"
                        className="h-9 w-36"
                        value={claimFrom}
                        onChange={(event) => {
                          setClaimFrom(event.target.value);
                          setClaimPage(1);
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Label className="whitespace-nowrap">To</Label>
                      <Input
                        type="date"
                        className="h-9 w-36"
                        value={claimTo}
                        onChange={(event) => {
                          setClaimTo(event.target.value);
                          setClaimPage(1);
                        }}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="cursor-pointer gap-2"
                      onClick={() => void exportFilteredClaims()}
                    >
                      <Download className="h-4 w-4" />
                      Export XML
                    </Button>
                  </>
                )}
                <div className="relative w-full max-w-lg">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder="Search records..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="py-16 text-center text-sm text-muted-foreground">
                Loading...
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-16 text-center text-sm text-muted-foreground">
                No records found
              </div>
            ) : (
              <RecordTable
                section={section}
                rows={filtered}
                canReceivePayment={role === "admin" || role === "account" || role === "frontdesk"}
                canCaptureResults={role === "admin" || role === "technician"}
                canViewReports={role === "admin" || role === "frontdesk" || role === "account" || role === "technician" || role === "doctor"}
                onReceivePayment={(order) => void openPayment(order)}
                onCaptureResults={(order) => void openResults(order)}
                onOpenReport={(order) => void openLaboratoryReport(order)}
                onDownloadReport={(order) => void openLaboratoryReport(order, true)}
                onSendReport={(order) => void sendLaboratoryReport(order)}
                getActionLoading={(orderId) => orderActionLoading[orderId]}
                onViewClaim={(claim) => setClaimDetails(claim)}
                onExportClaim={(claim) => void exportIndividualClaim(claim)}
                onEditUser={(user) => {
                  invalidateUserUploadSession();
                  setEditingUser(user);
                  setUserRole(user.role || "frontdesk");
                  setUserBranchIds(Array.isArray(user.branches) ? user.branches.map((branch: { id: string }) => branch.id) : []);
                  setUserImage(user.image || "");
                  setDialogOpen(true);
                }}
                onToggleUser={async (user) => {
                  try {
                    const response = await fetch(`${API_URL}/api/users/${user.id}`, {
                      method: "PATCH",
                      credentials: "include",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ active: !user.active }),
                    });
                    const result = await response.json().catch(() => null);
                    if (!response.ok) throw new Error(result?.error || "Unable to update user");
                    toast.success(user.active ? "User disabled" : "User enabled");
                    await load();
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Unable to update user");
                  }
                }}
              />
            )}
          </CardContent>
          {section === "claims" && (
            <div className="border-t px-4 py-3">
              <DataTablePagination
                currentPage={claimPage}
                pageCount={Math.max(1, Math.ceil(claimTotal / claimPageSize))}
                setCurrentPage={setClaimPage}
                pageSize={claimPageSize}
                setPageSize={(size) => {
                  setClaimPageSize(size);
                  setClaimPage(1);
                }}
                total={claimTotal}
              />
            </div>
          )}
          {section === "orders" && (
            <div className="border-t px-4 py-3">
              <DataTablePagination
                currentPage={orderPage}
                pageCount={Math.max(1, Math.ceil(orderTotal / orderPageSize))}
                setCurrentPage={setOrderPage}
                pageSize={orderPageSize}
                setPageSize={(size) => {
                  setOrderPageSize(size);
                  setOrderPage(1);
                }}
                total={orderTotal}
              />
            </div>
          )}
        </Card>
      )}
      <Dialog open={claimDetails != null} onOpenChange={(open) => !open && setClaimDetails(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>NHIA claim details</DialogTitle>
            <DialogDescription>
              {claimDetails?.claimId || "Individual claim"}
            </DialogDescription>
          </DialogHeader>
          {claimDetails && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-muted-foreground">Patient</span><p className="font-medium">{claimDetails.patientName}</p></div>
                <div><span className="text-muted-foreground">NHIA number</span><p className="font-medium">{claimDetails.nhisNumber || "—"}</p></div>
                <div><span className="text-muted-foreground">Patient number</span><p className="font-medium">{claimDetails.patientNumber || "—"}</p></div>
                <div><span className="text-muted-foreground">CCC</span><p className="font-medium">{claimDetails.claimCheckCode || "—"}</p></div>
                <div><span className="text-muted-foreground">Service date</span><p className="font-medium">{claimDetails.createdAt ? new Date(claimDetails.createdAt).toLocaleDateString() : "—"}</p></div>
                <div><span className="text-muted-foreground">Total cost</span><p className="font-medium">GH₵ {Number(claimDetails.totalAmount || 0).toFixed(2)}</p></div>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">Investigations</p>
                <div className="space-y-2">
                  {claimDetails.investigations?.map((item: any) => (
                    <div key={item.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <div><p className="font-medium">{item.name}</p><p className="text-xs text-muted-foreground">G-DRG: {item.gdrgCode || "—"}</p></div>
                      <span>GH₵ {Number(item.amount || 0).toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setClaimDetails(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={resultOrder != null}
        onOpenChange={(open) => {
          if (!open && !resultSaving) {
            ++resultRequestGeneration.current;
            resultDraftRef.current = {};
            resultCommentsRef.current = {};
            setResultDraft({});
            setResultComments({});
            setResultOrder(null);
            setResultError("");
          }
        }}
      >
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Capture laboratory results</DialogTitle>
            <DialogDescription>
              {resultOrder
                ? `${resultOrder.orderNumber} · ${resultOrder.patient?.firstName || ""} ${resultOrder.patient?.lastName || ""}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-5 py-2">
            {resultOrder?.items?.map((item: any) => (
              <Card key={item.id}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{item.investigation?.name || "Investigation"}</CardTitle>
                  <CardDescription>
                    {item.investigation?.specimenType || "Specimen"} · {item.parameters?.filter((p: any) => p.active).length || 0} parameter(s)
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {(item.parameters || []).filter((parameter: any) => parameter.active).map((parameter: any) => {
                    const key = `${item.id}:${parameter.id}`;
                    const draft = resultDraft[key] || { value: "", remarks: "" };
                    const numericValue = Number(draft.value);
                    const hasNumericValue =
                      parameter.dataType === "number" &&
                      draft.value.trim() !== "" &&
                      Number.isFinite(numericValue);
                    const low = parameter.effectiveReferenceLow == null
                      ? null
                      : Number(parameter.effectiveReferenceLow);
                    const high = parameter.effectiveReferenceHigh == null
                      ? null
                      : Number(parameter.effectiveReferenceHigh);
                    const generatedFlag = hasNumericValue
                      ? low != null && numericValue < low
                        ? "low"
                        : high != null && numericValue > high
                          ? "high"
                          : low != null || high != null
                            ? "normal"
                            : ""
                      : "";
                    const matchedReferenceText =
                      parameter.hasPatientMatchedRange
                        ? parameter.effectiveReferenceRange ||
                          (low != null || high != null
                            ? `${low ?? "—"} — ${high ?? "—"}`
                            : "")
                        : parameter.referenceRange || "";
                    return (
                      <div key={parameter.id} className="grid gap-3 rounded-md border p-3 md:grid-cols-[1fr_180px_1fr]">
                        <div className="space-y-2">
                          <Label>{parameter.name}{parameter.unit ? ` (${parameter.unit})` : ""}</Label>
                          <Input
                            value={draft.value}
                            placeholder={matchedReferenceText || "Enter result"}
                            onChange={(event) => setResultDraft((current) => ({
                              ...current,
                              [key]: { ...draft, value: event.target.value },
                            }))}
                          />
                          {matchedReferenceText && (
                            <p className="text-xs text-muted-foreground">Reference: {matchedReferenceText}</p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label>Flag</Label>
                          {generatedFlag ? (
                            <Badge
                              variant={generatedFlag === "normal" ? "secondary" : "destructive"}
                              className="mt-1"
                            >
                              {generatedFlag === "high"
                                ? "H - High"
                                : generatedFlag === "low"
                                  ? "L - Low"
                                  : "Normal"}
                            </Badge>
                          ) : (
                            <p className="mt-2 text-xs text-muted-foreground">Calculated from bounds</p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label>Remarks</Label>
                          <Input
                            value={draft.remarks}
                            onChange={(event) => setResultDraft((current) => ({
                              ...current,
                              [key]: { ...draft, remarks: event.target.value },
                            }))}
                          />
                        </div>
                      </div>
                    );
                  })}
                  <div className="space-y-2 rounded-md border p-3">
                    <Label htmlFor={`investigation-comment-${item.id}`}>
                      Investigation comment
                    </Label>
                    <Textarea
                      id={`investigation-comment-${item.id}`}
                      placeholder="Add comment for this investigation"
                      value={resultComments[item.id] || ""}
                      onChange={(event) =>
                        setResultComments((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="cursor-pointer"
                    disabled={resultSaving}
                    onClick={() => void saveResults(item)}
                  >
                    Save {item.investigation?.name || "investigation"} results
                  </Button>
                </CardContent>
              </Card>
            ))}
            {resultError && (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {resultError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                ++resultRequestGeneration.current;
                resultDraftRef.current = {};
                resultCommentsRef.current = {};
                setResultDraft({});
                setResultComments({});
                setResultOrder(null);
                setResultError("");
              }}
              disabled={resultSaving}
            >
              Close
            </Button>
            <Button
              type="button"
              className="cursor-pointer"
              onClick={() => void completeResultOrder()}
              disabled={resultSaving}
            >
              Complete report
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={paymentOrder != null}
        onOpenChange={(open) => {
          if (!open && !paymentSaving) {
            setPaymentOrder(null);
            setPaystackReference(null);
          }
        }}
      >
        <DialogContent 
        className="sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Receive payment</DialogTitle>
            <DialogDescription>
              {paymentOrder
                ? `Order ${paymentOrder.orderNumber} · Balance GH₵ ${Math.max(
                    0,
                    Number(paymentOrder.totalAmount || 0) -
                      Number(paymentOrder.paidAmount || 0),
                  ).toFixed(2)}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-2">
              <Label>Payment mode</Label>
              <Select
                value={paymentMethod}
                onValueChange={(value) => {
                  setPaymentMethod(value);
                  setPaystackReference(null);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="mobile_money">
                    MobileMoney (Paystack)
                  </SelectItem>
                  <SelectItem value="bank">Bank</SelectItem>
                  <SelectItem value="insurance">Insurance</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="paymentAmount">Amount (GH₵)</Label>
              <Input
                id="paymentAmount"
                type="number"
                min="0"
                step="0.01"
                value={paymentAmount}
                onChange={(event) => {
                  setPaymentAmount(event.target.value);
                  setPaystackReference(null);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="paymentDiscount">Discount (GH₵)</Label>
              <Input
                id="paymentDiscount"
                type="number"
                min="0"
                step="0.01"
                value={paymentDiscount}
                onChange={(event) => {
                  setPaymentDiscount(event.target.value);
                }}
              />
            </div>
            {paymentMethod !== "mobile_money" && (
              <div className="space-y-2">
                <Label htmlFor="paymentReference">Reference (optional)</Label>
                <Input
                  id="paymentReference"
                  value={paymentReference}
                  onChange={(event) => setPaymentReference(event.target.value)}
                />
              </div>
            )}
            {paymentError && (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {paymentError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="cursor-pointer"
              onClick={() => {
                setPaymentOrder(null);
                setPaystackReference(null);
              }}
              disabled={paymentSaving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="cursor-pointer"
              onClick={() => void startPayment()}
              disabled={
                paymentSaving ||
                (!Number.isFinite(Number(paymentAmount)) || Number(paymentAmount) < 0) ||
                (!Number.isFinite(Number(paymentDiscount || "0")) || Number(paymentDiscount || "0") < 0) ||
                (Number(paymentAmount) <= 0 && Number(paymentDiscount || "0") <= 0) ||
                (paymentMethod === "mobile_money" && Number(paymentAmount) <= 0)
              }
            >
              {paymentSaving
                ? "Processing..."
                : paymentMethod === "mobile_money"
                ? "Pay with Paystack"
                : "Receive payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WorkspaceClinicianSelect({
  clinicians,
  loading,
  value,
  onChange,
}: {
  clinicians: any[];
  loading: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = clinicians.find((clinician) => clinician.id === value);
  const filtered = clinicians.filter((clinician) =>
    `${clinician.name} ${clinician.facility?.name || ""} ${clinician.facility?.code || ""} ${clinician.phone || ""} ${clinician.email || ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-2">
      <Label>Clinician <span className="text-destructive">*</span></Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            className="w-full justify-between"
            disabled={loading}
          >
            {selected
              ? `${selected.name}${selected.facility?.name ? ` — ${selected.facility.name}${selected.facility.code ? ` (${selected.facility.code})` : ""}` : ""}`
              : loading
                ? "Loading clinicians..."
                : "Search and select clinician"}
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Search name, phone or email..."
              value={search}
              onValueChange={setSearch}
              disabled={loading}
            />
            <CommandList>
              <CommandEmpty>
                {loading ? "Loading clinicians..." : "No clinician found."}
              </CommandEmpty>
              <CommandGroup>
                {filtered.map((clinician) => (
                  <CommandItem key={clinician.id} value={clinician.id} onSelect={() => { onChange(clinician.id); setOpen(false); }}>
                    <Check className={`mr-2 h-4 w-4 ${clinician.id === value ? "opacity-100" : "opacity-0"}`} />
                    <div>
                      <div>{clinician.name}{clinician.facility?.name ? ` — ${clinician.facility.name}${clinician.facility.code ? ` (${clinician.facility.code})` : ""}` : ""}</div>
                      {(clinician.phone || clinician.email) && (
                        <div className="text-xs text-muted-foreground">{[clinician.phone, clinician.email].filter(Boolean).join(" · ")}</div>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Field({
  name,
  label,
  type = "text",
  required = false,
  step,
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  step?: number | string;
  defaultValue?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        required={required}
        step={step}
        defaultValue={defaultValue}
      />
    </div>
  );
}

function FacilityField({ facilities }: { facilities: any[] }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const selected = facilities.find((facility) => facility.id === value);
  return (
    <div className="space-y-2">
      <Label htmlFor="facilityId">Facility</Label>
      <input type="hidden" name="facilityId" value={value} required />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between">
            {selected ? `${selected.name}${selected.code ? ` — ${selected.code}` : ""}` : "Select facility"}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder="Search facilities..." />
            <CommandList>
              <CommandEmpty>No facility found.</CommandEmpty>
              <CommandGroup>
                {facilities.map((facility) => (
                  <CommandItem
                    key={facility.id}
                    value={`${facility.name} ${facility.code || ""}`}
                    onSelect={() => {
                      setValue(facility.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={`mr-2 h-4 w-4 ${value === facility.id ? "opacity-100" : "opacity-0"}`} />
                    {facility.name}{facility.code ? ` — ${facility.code}` : ""}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function RoleField({
  value,
  onValueChange,
}: {
  value: "admin" | "frontdesk" | "account" | "technician" | "doctor";
  onValueChange: (value: "admin" | "frontdesk" | "account" | "technician" | "doctor") => void;
}) {
  return (
    <div className="space-y-2">
      <Label>Role</Label>
      <Select name="role" required value={value} onValueChange={(next) => onValueChange(next as "admin" | "frontdesk" | "account" | "technician" | "doctor")}>
        <SelectTrigger>
          <SelectValue placeholder="Select role" />
        </SelectTrigger>
        <SelectContent>
          {["admin", "frontdesk", "account", "technician", "doctor"].map(
            (role) => (
              <SelectItem key={role} value={role}>
                {role}
              </SelectItem>
            ),
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function BranchAssignmentField({
  branches,
  role,
  value,
  onChange,
  disabled,
}: {
  branches: Array<{ id: string; name: string; code?: string }>;
  role: "admin" | "frontdesk" | "account" | "technician" | "doctor";
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selectedBranches = branches.filter((branch) => value.includes(branch.id));
  const required = role !== "admin";
  const title = selectedBranches.length
    ? selectedBranches.map((branch) => branch.code || branch.name).join(", ")
    : required ? "Select at least one branch" : "No branch assigned";

  return (
    <div className="space-y-2">
      <Label>Assigned branches</Label>
      <input type="hidden" name="branchIds" value={value.join(",")} required={required} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between" disabled={disabled}>
            <span className="truncate">{title}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder="Search branches..." />
            <CommandList>
              <CommandEmpty>No branch found.</CommandEmpty>
              <CommandGroup>
                {branches.map((branch) => {
                  const checked = value.includes(branch.id);
                  return (
                    <CommandItem
                      key={branch.id}
                      value={`${branch.name} ${branch.code || ""}`}
                      onSelect={() => {
                        onChange(
                          checked
                            ? value.filter((id) => id !== branch.id)
                            : [...value, branch.id],
                        );
                      }}
                    >
                      <Check className={`mr-2 h-4 w-4 ${checked ? "opacity-100" : "opacity-0"}`} />
                      {branch.name}{branch.code ? ` — ${branch.code}` : ""}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {disabled && <p className="text-xs text-muted-foreground">Assigned branches are fixed after registration.</p>}
      {!disabled && required && value.length === 0 && (
        <p className="text-xs text-muted-foreground">At least one branch is required for non-admin users.</p>
      )}
    </div>
  );
}

function PatientField({ patients }: { patients: any[] }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const selected = patients.find((patient) => patient.id === value);
  return (
    <div className="space-y-2">
      <Label htmlFor="patientId">Patient</Label>
      <input type="hidden" name="patientId" value={value} required />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between">
            {selected ? `${selected.firstName} ${selected.lastName} — ${selected.patientNumber}` : "Select patient"}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder="Search name or patient number..." />
            <CommandList>
              <CommandEmpty>No patient found.</CommandEmpty>
              <CommandGroup>
                {patients.map((patient) => (
                  <CommandItem
                    key={patient.id}
                    value={`${patient.firstName} ${patient.lastName} ${patient.patientNumber} ${patient.nhisNumber || ""}`}
                    onSelect={() => {
                      setValue(patient.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={`mr-2 h-4 w-4 ${value === patient.id ? "opacity-100" : "opacity-0"}`} />
                    {patient.firstName} {patient.lastName} — {patient.patientNumber}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function BranchScopeField({
  branches,
  value,
  onChange,
  required = false,
  allowAll = false,
}: {
  branches: Array<{ id: string; name: string; code?: string }>;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  allowAll?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = branches.find((branch) => branch.id === value);
  const options = allowAll
    ? [{ id: "", name: "All branches", code: "" }, ...branches]
    : branches;
  const selectedLabel = selected
    ? `${selected.name}${selected.code ? ` — ${selected.code}` : ""}`
    : allowAll
      ? "All branches"
      : "Select branch";
  return (
    <div className="space-y-2">
      <Label>Branch</Label>
      {required && <input type="hidden" name="branchId" value={value} required />}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between">
            {selectedLabel}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder="Search branches..." />
            <CommandList>
              <CommandEmpty>No branch found.</CommandEmpty>
              <CommandGroup>
                {options.map((branch) => (
                  <CommandItem
                    key={branch.id || "all"}
                    value={`${branch.name} ${branch.code || ""}`}
                    onSelect={() => {
                      onChange(branch.id);
                      setOpen(false);
                    }}
                  >
                    <Check className={`mr-2 h-4 w-4 ${value === branch.id ? "opacity-100" : "opacity-0"}`} />
                    {branch.name}{branch.code ? ` — ${branch.code}` : ""}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function InvestigationField({ investigations }: { investigations: any[] }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const selected = investigations.find((item) => item.id === value);
  return (
    <div className="space-y-2">
      <Label htmlFor="investigationIds">Investigations</Label>
      <input type="hidden" name="investigationIds" value={value} required />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between">
            {selected
              ? `${selected.name} — GH₵ ${(selected.covered
                  ? Number(selected.topUp || 0)
                  : Number(selected.uncoveredTariff || 0)).toFixed(2)}`
              : "Select investigation"}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder="Search investigations..." />
            <CommandList>
              <CommandEmpty>No investigation found.</CommandEmpty>
              <CommandGroup>
                {investigations.map((item) => {
                  const charge = item.covered
                    ? Number(item.topUp || 0)
                    : Number(item.uncoveredTariff || 0);
                  return (
                    <CommandItem
                      key={item.id}
                      value={`${item.name} ${item.gdrgCode || ""} ${item.code || ""}`}
                      onSelect={() => {
                        setValue(item.id);
                        setOpen(false);
                      }}
                    >
                      <Check className={`mr-2 h-4 w-4 ${value === item.id ? "opacity-100" : "opacity-0"}`} />
                      {item.name} — GH₵ {charge.toFixed(2)}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function RecordTable({
  section,
  rows,
  canReceivePayment = false,
  canCaptureResults = false,
  canViewReports = false,
  onReceivePayment,
  onCaptureResults,
  onOpenReport,
  onDownloadReport,
  onSendReport,
  getActionLoading,
  onEditUser,
  onToggleUser,
  onViewClaim,
  onExportClaim,
}: {
  section: Props["section"];
  rows: any[];
  canReceivePayment?: boolean;
  canCaptureResults?: boolean;
  canViewReports?: boolean;
  onReceivePayment?: (order: any) => void;
  onCaptureResults?: (order: any) => void;
  onOpenReport?: (order: any) => void;
  onDownloadReport?: (order: any) => void;
  onSendReport?: (order: any) => void;
  getActionLoading?: (orderId: string) => "payment" | "results" | "print" | "download" | "send" | undefined;
  onEditUser?: (user: any) => void;
  onToggleUser?: (user: any) => void;
  onViewClaim?: (claim: any) => void;
  onExportClaim?: (claim: any) => void;
}) {
  const patientName = (row: any) =>
    `${row.firstName || ""} ${row.lastName || ""}`.trim();
  const columns: Record<Props["section"], string[]> = {
    patients: ["patientNumber", "name", "phone", "nhisNumber", "createdAt"],
    orders: [
      "orderNumber",
      "patient",
      "status",
      "paymentStatus",
      "totalAmount",
      "createdAt",
    ],
    investigations: [
      "gdrgCode",
      "name",
      "specimenType",
      "coveredTariff",
      "topUp",
      "uncoveredTariff",
      "covered",
      "active",
    ],
    facilities: ["name", "code", "phone", "nhiaFacilityCode"],
    users: ["name", "email", "role", "branches", "active"],
    claims: [
      "claimId",
      "patientName",
      "nhisNumber",
      "totalAmount",
      "createdAt",
    ],
    reports: ["name"],
  };
  const tableColumns = [
    ...columns[section],
    ...(section === "orders" ? ["actions"] : []),
    ...(section === "users" ? ["actions"] : []),
    ...(section === "claims" ? ["actions"] : []),
  ];
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {tableColumns.map((column) => (
            <TableHead key={column}>
              {column === "nhisNumber"
                ? "NHIS"
                : column === "claimId"
                ? "Claim ID"
                : column === "patientName"
                ? "Patient Name"
                : column === "totalAmount"
                ? "Total Cost"
                : column === "paymentStatus"
                ? "Payment"
                : column === "actions"
                ? "Action"
                : column
                    .replace(/([A-Z])/g, " $1")
                    .replace(/^./, (char) => char.toUpperCase())}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            {tableColumns.map((column) => (
              <TableCell key={column}>
                {column === "actions" ? (
                  section === "claims" ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="cursor-pointer"
                        onClick={() => onViewClaim?.(row)}
                      >
                        <Eye className="mr-1 h-3.5 w-3.5" />
                        View
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="cursor-pointer"
                        onClick={() => onExportClaim?.(row)}
                      >
                        <Download className="mr-1 h-3.5 w-3.5" />
                        Export XML
                      </Button>
                    </div>
                  ) : section === "users" ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="cursor-pointer"
                        onClick={() => onEditUser?.(row)}
                      >
                        <Edit className="mr-1 h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant={row.active ? "destructive" : "outline"}
                        className="cursor-pointer"
                        onClick={() => onToggleUser?.(row)}
                      >
                        <Power className="mr-1 h-3.5 w-3.5" />
                        {row.active ? "Disable" : "Enable"}
                      </Button>
                    </div>
                  ) : Number(row.paidAmount || 0) < Number(row.totalAmount || 0) ? (
                    <div className="flex flex-wrap gap-2">
                      {canReceivePayment && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="cursor-pointer"
                          onClick={() => onReceivePayment?.(row)}
                          disabled={getActionLoading?.(row.id) === "payment"}
                        >
                          {getActionLoading?.(row.id) === "payment" && (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          )}
                          Receive payment
                        </Button>
                      )}
                      {canCaptureResults && (
                        <span className="text-xs text-muted-foreground">Payment required</span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {canCaptureResults && row.status !== "completed" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="cursor-pointer"
                          onClick={() => onCaptureResults?.(row)}
                          disabled={getActionLoading?.(row.id) === "results"}
                        >
                          {getActionLoading?.(row.id) === "results" ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FileText className="mr-1 h-3.5 w-3.5" />
                          )}
                          Capture results
                        </Button>
                      )}
                      {row.status === "completed" && (
                        <>
                          {canCaptureResults && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="cursor-pointer"
                              onClick={() => onCaptureResults?.(row)}
                              disabled={getActionLoading?.(row.id) === "results"}
                            >
                              {getActionLoading?.(row.id) === "results" ? (
                                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <FileText className="mr-1 h-3.5 w-3.5" />
                              )}
                              Edit results
                            </Button>
                          )}
                          {canViewReports && (
                            <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="cursor-pointer"
                            onClick={() => onOpenReport?.(row)}
                            disabled={getActionLoading?.(row.id) !== undefined}
                          >
                            {getActionLoading?.(row.id) === "print" ? (
                              <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Loading...</>
                            ) : "Print"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="cursor-pointer"
                            onClick={() => onDownloadReport?.(row)}
                            disabled={getActionLoading?.(row.id) !== undefined}
                          >
                            {getActionLoading?.(row.id) === "download" ? (
                              <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Downloading...</>
                            ) : (
                              <><Download className="mr-1 h-3.5 w-3.5" />Download</>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="cursor-pointer"
                            onClick={() => onSendReport?.(row)}
                            disabled={getActionLoading?.(row.id) !== undefined || !row.clinicianId}
                            title={!row.clinicianId ? "No clinician is assigned to this order" : undefined}
                          >
                            {getActionLoading?.(row.id) === "send" ? (
                              <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Sending...</>
                            ) : !row.clinicianId ? (
                              <><Mail className="mr-1 h-3.5 w-3.5" />No clinician</>
                            ) : (
                              <><Mail className="mr-1 h-3.5 w-3.5" />Send</>
                            )}
                          </Button>
                            </>
                          )}
                        </>
                      )}
                      {row.status !== "completed" && !canCaptureResults && <Badge>Paid</Badge>}
                    </div>
                  )
                ) : column === "name" && section === "patients" ? (
                  patientName(row)
                ) : column === "patient" ? (
                  `${row.patient?.firstName || ""} ${row.patient?.lastName || ""}`.trim() ||
                  "—"
                ) : column === "branches" && section === "users" ? (
                  Array.isArray(row.branches) && row.branches.length > 0
                    ? row.branches.map((branch: { code?: string; name?: string }) => branch.code || branch.name).join(", ")
                    : "—"
                ) : column === "active" ? (
                  <Badge variant={row[column] ? "default" : "secondary"}>
                    {row[column] ? "Active" : "Inactive"}
                  </Badge>
                ) : column === "status" ? (
                  <Badge
                    variant={
                      row[column] === "completed" || row[column] === "paid"
                        ? "default"
                        : "secondary"
                    }
                  >
                    {row[column] || "—"}
                  </Badge>
                ) : row[column] == null ? (
                  "—"
                ) : typeof row[column] === "object" ? (
                  JSON.stringify(row[column])
                ) : (
                  String(row[column])
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ReportView({ row }: { row?: any }) {
  if (!row)
    return (
      <Card>
        <CardContent className="py-16 text-center text-muted-foreground">
          Select a period to generate a summary
        </CardContent>
      </Card>
    );
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {[
        ["Total orders", row.totalOrders],
        ["Completed", row.completed],
        ["Pending", row.pending],
        [
          "Collected",
          `GH₵ ${Number(row.totalCollected || 0).toLocaleString()}`,
        ],
      ].map(([label, value]) => (
        <Card key={String(label)}>
          <CardHeader>
            <CardDescription>{label}</CardDescription>
            <CardTitle className="text-2xl">{value}</CardTitle>
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}
