import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronsUpDown,
  Pencil,
  Plus,
  Search,
  UserRoundPlus,
} from "lucide-react";
import { Breadcrumb } from "@/components/refine-ui/layout/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { toast } from "sonner";
import { DataTablePagination } from "@/components/refine-ui/data-table/data-table-pagination";

import { API_URL } from "@/providers/constants";

type Facility = { id: string; name: string; code?: string };
type Branch = { id: string; name: string; code?: string };
type Clinician = { id: string; name: string; phone?: string; email?: string; active: boolean };
type Investigation = {
  id: string;
  code?: string;
  gdrgCode?: string;
  name: string;
  specimenType?: string;
  price: string | number;
  coveredTariff: string | number;
  uncoveredTariff: string | number;
  topUp: string | number;
  covered: boolean;
  active: boolean;
  facilityId: string;
};
type Patient = {
  id: string;
  branchId?: string;
  facilityId: string;
  patientNumber: string;
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
  address?: string;
  nhisNumber?: string;
  nhisStatus?: string;
  isInsured?: boolean;
  dateOfBirth?: string;
  gender?: string;
  createdAt: string;
};

const DEFAULT_PATIENT_EMAIL = "patient@email.com";

function getInvestigationCharge(test: Investigation) {
  return test.covered
    ? Number(test.topUp || 0)
    : Number(test.uncoveredTariff || 0);
}

export function PatientsPage() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [investigations, setInvestigations] = useState<Investigation[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [facilityId, setFacilityId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [clinicianId, setClinicianId] = useState("");
  const [selectedTests, setSelectedTests] = useState<string[]>([]);
  const [investigationSearch, setInvestigationSearch] = useState("");
  const [patientMode, setPatientMode] = useState<"new" | "existing">("new");
  const [isInsured, setIsInsured] = useState(false);
  const [requestIsInsured, setRequestIsInsured] = useState(false);
  const [selectedExistingPatientId, setSelectedExistingPatientId] =
    useState("");
  const [requestDialogOpen, setRequestDialogOpen] = useState(false);
  const [requestPatient, setRequestPatient] = useState<Patient | null>(null);
  const [requestFacilityId, setRequestFacilityId] = useState("");
  const [requestBranchId, setRequestBranchId] = useState("");
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [editingFacilityId, setEditingFacilityId] = useState("");
  const [editingBranchId, setEditingBranchId] = useState("");
  const [editingIsInsured, setEditingIsInsured] = useState(false);
  const [editingGender, setEditingGender] = useState("");
  const [editingNhisStatus, setEditingNhisStatus] = useState("");
  const [updatingPatient, setUpdatingPatient] = useState(false);
  const [editingError, setEditingError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{
    patientNumber: string;
    orderNumber: string;
    totalAmount: string;
    operation: "registered" | "requested";
  } | null>(null);
  const requestGeneration = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const requestDialogGeneration = useRef(0);
  const pendingPatientSaves = useRef<Set<string>>(new Set());
  const patientSaveGeneration = useRef<Map<string, number>>(new Map());
  const editDialogGeneration = useRef(0);

  const load = async (loadPage = page, loadPageSize = pageSize, loadSearch = debouncedSearch) => {
    const generation = ++requestGeneration.current;
    setLoading(true);
    setLoadError("");
    try {
      const patientParams = new URLSearchParams({
        page: String(loadPage),
        pageSize: String(loadPageSize),
      });
      if (loadSearch.trim()) patientParams.set("search", loadSearch.trim());
      const patientResponse = await fetch(
        `${API_URL}/api/patients?${patientParams}`,
        { credentials: "include" },
      );
      if (!patientResponse.ok)
        throw new Error(
          `Unable to load patient records (${patientResponse.status})`,
        );
      const patientData = await patientResponse.json();
      if (generation !== requestGeneration.current) return;
      setPatients(
        Array.isArray(patientData.data)
          ? patientData.data
          : Array.isArray(patientData)
          ? patientData
          : [],
      );
      setTotal(
        Number(
          patientData.total ||
            (Array.isArray(patientData) ? patientData.length : 0),
        ),
      );
    } catch (loadFailure) {
      if (generation === requestGeneration.current) {
        setPatients([]);
        setLoadError(
          loadFailure instanceof Error
            ? loadFailure.message
            : "Unable to load patient records",
        );
      }
    } finally {
      if (generation === requestGeneration.current) setLoading(false);
    }

    const lookupGeneration = generation;
    const lookupResults = await Promise.allSettled([
      fetch(`${API_URL}/api/branches`, { credentials: "include" }),
      fetch(`${API_URL}/api/facilities`, { credentials: "include" }),
      (async () => {
        const clinicians: Clinician[] = [];
        let lookupPage = 1;
        while (true) {
          const response = await fetch(`${API_URL}/api/clinicians?page=${lookupPage}&pageSize=100`, { credentials: "include" });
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
          lookupPage += 1;
        }
        return new Response(JSON.stringify(clinicians), { status: 200 });
      })(),
      (async () => {
        const investigations: Investigation[] = [];
        let lookupPage = 1;
        while (true) {
          const response = await fetch(`${API_URL}/api/investigations?page=${lookupPage}&pageSize=100`, { credentials: "include" });
          if (!response.ok) throw new Error("Unable to load investigations");
          const payload = await response.json();
          const rows = Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : [];
          const seen = new Set(investigations.map((item) => item.id));
          for (const row of rows) {
            if (!seen.has(row.id)) {
              investigations.push(row);
              seen.add(row.id);
            }
          }
          if (rows.length === 0 || investigations.length >= Number(payload.total || investigations.length)) break;
          lookupPage += 1;
        }
        return new Response(JSON.stringify(investigations), { status: 200 });
      })(),
    ]);
    if (lookupGeneration !== requestGeneration.current) return;

    const [branchResult, facilityResult, clinicianResult, investigationResult] = lookupResults;
    const lookupErrors: string[] = [];
    if (branchResult.status === "fulfilled" && branchResult.value.ok) {
      try {
        const branchData = await branchResult.value.json();
        if (lookupGeneration === requestGeneration.current) {
          setBranches(Array.isArray(branchData) ? branchData : []);
        }
      } catch {
        if (lookupGeneration === requestGeneration.current)
          lookupErrors.push("Branches returned invalid data");
      }
    } else {
      if (lookupGeneration === requestGeneration.current)
        lookupErrors.push("Branches are unavailable");
    }
    if (facilityResult.status === "fulfilled" && facilityResult.value.ok) {
      try {
        const facilityData = await facilityResult.value.json();
        if (lookupGeneration === requestGeneration.current) {
          setFacilities(Array.isArray(facilityData) ? facilityData : []);
        }
      } catch {
        if (lookupGeneration === requestGeneration.current)
          lookupErrors.push("Referring facilities returned invalid data");
      }
    } else {
      if (lookupGeneration === requestGeneration.current)
        lookupErrors.push("Referring facilities are unavailable");
    }
    if (clinicianResult.status === "fulfilled" && clinicianResult.value.ok) {
      try {
        const clinicianData = await clinicianResult.value.json();
        const rows = Array.isArray(clinicianData)
          ? clinicianData
          : Array.isArray(clinicianData.data)
            ? clinicianData.data
            : [];
        if (lookupGeneration === requestGeneration.current) {
          setClinicians(rows.filter((clinician: Clinician) => clinician.active));
        }
      } catch {
        if (lookupGeneration === requestGeneration.current)
          lookupErrors.push("Clinicians returned invalid data");
      }
    } else if (lookupGeneration === requestGeneration.current) {
      lookupErrors.push("Clinicians are unavailable");
    }
    if (
      investigationResult.status === "fulfilled" &&
      investigationResult.value.ok
    ) {
      try {
        const investigationData = await investigationResult.value.json();
        if (lookupGeneration === requestGeneration.current) {
          setInvestigations(
            Array.isArray(investigationData.data)
              ? investigationData.data
              : Array.isArray(investigationData)
                ? investigationData
                : [],
          );
        }
      } catch {
        if (lookupGeneration === requestGeneration.current)
          lookupErrors.push("Investigations returned invalid data");
      }
    } else {
      if (lookupGeneration === requestGeneration.current)
        lookupErrors.push("Investigations are unavailable");
    }
    if (
      lookupGeneration === requestGeneration.current &&
      lookupErrors.length > 0
    ) {
      setLoadError((current) =>
        current
          ? `${current}. ${lookupErrors.join(". ")}`
          : lookupErrors.join(". "),
      );
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    void load(page, pageSize, debouncedSearch);
  }, [page, pageSize, debouncedSearch]);

  useEffect(() => {
    if (!branchId && branches.length === 1) setBranchId(branches[0].id);
  }, [branchId, branches]);

  useEffect(() => {
    if (!requestBranchId && requestPatient?.branchId) setRequestBranchId(requestPatient.branchId);
  }, [requestBranchId, requestPatient]);

  const availableTests = useMemo(
    () => investigations.filter((test) => test.active),
    [investigations],
  );

  const charge = useMemo(
    () =>
      availableTests
        .filter((test) => selectedTests.includes(test.id))
        .reduce(
          (total, test) => total + getInvestigationCharge(test),
          0,
        ),
    [availableTests, selectedTests],
  );

  const filteredPatients = patients;

  const filteredInvestigations = availableTests.filter((test) =>
    `${test.name} ${test.code || ""} ${test.gdrgCode || ""} ${
      test.specimenType || ""
    }`
      .toLowerCase()
      .includes(investigationSearch.toLowerCase()),
  );

  const toggleTest = (id: string, checked: boolean) => {
    setSelectedTests((current) =>
      checked ? [...current, id] : current.filter((testId) => testId !== id),
    );
  };

  const openExistingRequest = (patient: Patient) => {
    ++requestDialogGeneration.current;
    setRequestPatient(patient);
    setRequestBranchId(patient.branchId || "");
    setRequestFacilityId("");
    setClinicianId("");
    setRequestIsInsured(Boolean(patient.isInsured));
    setSelectedTests([]);
    setInvestigationSearch("");
    setError("");
    setRequestDialogOpen(true);
  };

  const formatDateForInput = (value?: string) => {
    if (!value) return "";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toISOString().slice(0, 10);
  };

  const openEditPatient = (patient: Patient) => {
    ++editDialogGeneration.current;
    setEditingPatient(patient);
    setEditingBranchId(patient.branchId || "");
    setEditingFacilityId(patient.facilityId);
    const insured = Boolean(patient.isInsured);
    setEditingIsInsured(insured);
    setEditingGender(patient.gender || "");
    setEditingNhisStatus(insured ? patient.nhisStatus || "active" : "");
    setEditingError("");
    setEditDialogOpen(true);
  };

  const closeEditPatientDialog = () => {
    ++editDialogGeneration.current;
    setEditDialogOpen(false);
    setEditingPatient(null);
    setEditingBranchId("");
    setEditingFacilityId("");
    setEditingIsInsured(false);
    setEditingGender("");
    setEditingNhisStatus("");
    setEditingError("");
    setUpdatingPatient(false);
  };

  const submitPatientUpdate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingPatient) return;
    const generation = editDialogGeneration.current;
    const editingPatientId = editingPatient.id;
    if (pendingPatientSaves.current.has(editingPatientId)) {
      setEditingError("A save is already in progress for this patient.");
      return;
    }
    if (!editingFacilityId) {
      setEditingError("Select the referring facility.");
      return;
    }
    if (!editingBranchId) {
      setEditingError("Select the branch.");
      return;
    }

    const form = new FormData(event.currentTarget);
    const firstName = String(form.get("firstName") || "").trim();
    const lastName = String(form.get("lastName") || "").trim();
    const dateOfBirth = String(form.get("dateOfBirth") || "").trim();
    const phone = String(form.get("phone") || "").trim();
    const email = String(form.get("email") || "").trim();
    const address = String(form.get("address") || "").trim();
    const nhisNumber = String(form.get("nhisNumber") || "").trim();

    if (!firstName || !lastName) {
      setEditingError("First name and last name are required.");
      return;
    }
    if (!email) {
      setEditingError("Email address is required.");
      return;
    }
    if (editingIsInsured && (!nhisNumber || !editingNhisStatus)) {
      setEditingError("NHIS number and NHIS status are required for insured patients.");
      return;
    }

    setUpdatingPatient(true);
    setEditingError("");
    const saveGeneration = (patientSaveGeneration.current.get(editingPatientId) || 0) + 1;
    patientSaveGeneration.current.set(editingPatientId, saveGeneration);
    pendingPatientSaves.current.add(editingPatientId);
    try {
      const response = await fetch(`${API_URL}/api/patients/${editingPatientId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: editingBranchId,
          facilityId: editingFacilityId,
          firstName,
          lastName,
          dateOfBirth: dateOfBirth || undefined,
          gender: editingGender || undefined,
          phone: phone || undefined,
          email,
          address: address || undefined,
          isInsured: editingIsInsured,
          nhisNumber: editingIsInsured ? nhisNumber : undefined,
          nhisStatus: editingIsInsured ? editingNhisStatus : undefined,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Unable to update patient");
      if (patientSaveGeneration.current.get(editingPatientId) === saveGeneration) {
        setPatients((current) =>
          current.map((patient) =>
            patient.id === editingPatientId
              ? { ...patient, ...body }
              : patient,
          ),
        );
      }
      if (generation === editDialogGeneration.current) {
        toast.success("Patient updated", {
          description: `${firstName} ${lastName} details were saved.`,
        });
        closeEditPatientDialog();
      }
    } catch (updateFailure) {
      const message = updateFailure instanceof Error ? updateFailure.message : "Unable to update patient";
      if (generation === editDialogGeneration.current) {
        setEditingError(message);
        toast.error("Unable to update patient", { description: message });
      }
    } finally {
      if (patientSaveGeneration.current.get(editingPatientId) === saveGeneration) {
        pendingPatientSaves.current.delete(editingPatientId);
      }
      if (generation === editDialogGeneration.current) {
        setUpdatingPatient(false);
      }
    }
  };

  const submitExistingRequest = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!requestPatient) return;
    const generation = requestDialogGeneration.current;
    if (!requestFacilityId) {
      setError("Select the referring facility.");
      return;
    }
    if (!requestBranchId) {
      setError("Select the branch.");
      return;
    }
    if (!clinicianId) {
      setError("Select the referring clinician.");
      return;
    }
    if (selectedTests.length === 0) {
      setError("Select at least one laboratory test.");
      return;
    }
    setSaving(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const nhisNumber = String(form.get("nhisNumber") || "").trim();
    const nhisStatus = String(form.get("nhisStatus") || "").trim();
    const claimCheckCode = String(form.get("claimCheckCode") || "").trim();
    if (requestIsInsured && (!nhisNumber || !nhisStatus || !claimCheckCode)) {
      setSaving(false);
      setError("NHIS number, NHIS status, and Claims Check Code (CCC) are required for insured patients.");
      return;
    }
    try {
      const response = await fetch(`${API_URL}/api/orders`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: requestBranchId,
          facilityId: requestFacilityId,
          patientId: requestPatient.id,
          clinicianId,
          isInsured: requestIsInsured,
          nhisNumber: nhisNumber || undefined,
          nhisStatus: nhisStatus || undefined,
          claimCheckCode: claimCheckCode || undefined,
          investigationIds: selectedTests,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.error || "Unable to create laboratory request");
      toast.success("Laboratory request created", {
        description: `Request ${body.orderNumber || ""} was created for ${
          requestPatient.firstName
        } ${requestPatient.lastName}.`,
      });
      if (generation === requestDialogGeneration.current) {
        setRequestDialogOpen(false);
        setSelectedTests([]);
      }
      setPatients((current) =>
        current.map((patient) =>
          patient.id === requestPatient.id
            ? {
                ...patient,
                branchId: requestBranchId,
                isInsured: requestIsInsured,
                nhisNumber: nhisNumber || undefined,
                nhisStatus: nhisStatus || undefined,
              }
            : patient,
        ),
      );
      setSuccess({
        patientNumber: requestPatient.patientNumber,
        orderNumber: body.orderNumber || "",
        totalAmount: body.totalAmount || charge.toFixed(2),
        operation: "requested",
      });
    } catch (submissionFailure) {
      const message =
        submissionFailure instanceof Error
          ? submissionFailure.message
          : "Unable to create laboratory request";
      if (generation === requestDialogGeneration.current) setError(message);
      toast.error("Unable to create laboratory request", {
        description: message,
      });
    } finally {
      setSaving(false);
    }
  };

  const closeRegistrationDialog = () => {
    setDialogOpen(false);
    setBranchId("");
    setSelectedTests([]);
    setInvestigationSearch("");
    setIsInsured(false);
    setClinicianId("");
    setError("");
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSuccess(null);
    if (!facilityId) {
      setError("Select the referring facility.");
      return;
    }
    if (!branchId) {
      setError("Select the branch.");
      return;
    }
    if (!clinicianId) {
      setError("Select the referring clinician.");
      return;
    }
    if (selectedTests.length === 0) {
      setError("Select at least one laboratory test.");
      return;
    }
    if (patientMode === "existing") {
      const existingPatient = patients.find(
        (patient) => patient.id === selectedExistingPatientId,
      );
      if (!existingPatient) {
        setError("Search for and select an existing patient.");
        return;
      }
      setSaving(true);
      try {
        const form = new FormData(event.currentTarget);
        const nhisNumber = String(form.get("nhisNumber") || "").trim();
        const nhisStatus = String(form.get("nhisStatus") || "").trim();
        const claimCheckCode = String(form.get("claimCheckCode") || "").trim();
        if (isInsured && (!nhisNumber || !nhisStatus || !claimCheckCode)) {
          setSaving(false);
          setError("NHIS number, NHIS status, and Claims Check Code (CCC) are required for insured patients.");
          return;
        }
        const response = await fetch(`${API_URL}/api/orders`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            branchId,
            facilityId,
            patientId: existingPatient.id,
            clinicianId,
            isInsured,
            nhisNumber: nhisNumber || undefined,
            nhisStatus: nhisStatus || undefined,
            claimCheckCode: claimCheckCode || undefined,
            investigationIds: selectedTests,
          }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(body?.error || "Unable to create laboratory request");
        toast.success("Laboratory request created", {
          description: `Request ${body.orderNumber || ""} was created for ${
            existingPatient.firstName
          } ${existingPatient.lastName}.`,
        });
        setPatients((current) =>
          current.map((patient) =>
            patient.id === existingPatient.id
              ? {
                  ...patient,
                  branchId,
                  isInsured,
                  nhisNumber: nhisNumber || undefined,
                  nhisStatus: nhisStatus || undefined,
                }
              : patient,
          ),
        );
        setSuccess({
          patientNumber: existingPatient.patientNumber,
          orderNumber: body.orderNumber || "",
          totalAmount: body.totalAmount || charge.toFixed(2),
          operation: "requested",
        });
        setDialogOpen(false);
        setSelectedTests([]);
        setInvestigationSearch("");
        setSelectedExistingPatientId("");
        setPatientMode("new");
      } catch (submissionFailure) {
        const message =
          submissionFailure instanceof Error
            ? submissionFailure.message
            : "Unable to create laboratory request";
        setError(message);
        toast.error("Unable to create laboratory request", {
          description: message,
        });
      } finally {
        setSaving(false);
      }
      return;
    }
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    const newPatientEmail = String(values.email || "").trim();
    if (!newPatientEmail) {
      setError("Email address is required.");
      return;
    }
    if (isInsured && (!String(values.nhisNumber || "").trim() || !String(values.nhisStatus || "").trim() || !String(values.claimCheckCode || "").trim())) {
      setError("NHIS number, NHIS status, and Claims Check Code (CCC) are required for insured patients.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${API_URL}/api/patients/register-request`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          facilityId,
          firstName: values.firstName,
          lastName: values.lastName,
          dateOfBirth: values.dateOfBirth || undefined,
          gender: values.gender || undefined,
          phone: values.phone || undefined,
          email: newPatientEmail,
          address: values.address || undefined,
          nhisNumber: values.nhisNumber || undefined,
          nhisStatus: values.nhisStatus || undefined,
          isInsured,
          claimCheckCode: values.claimCheckCode || undefined,
          clinicianId,
          notes: values.notes || undefined,
          investigationIds: selectedTests,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.error || "Unable to register patient");
      toast.success("Patient registered", {
        description: `${body.patient.patientNumber} was registered and a laboratory request was created.`,
      });
      setSuccess({
        patientNumber: body.patient.patientNumber,
        orderNumber: body.order.orderNumber,
        totalAmount: body.totalAmount,
        operation: "registered",
      });
      setDialogOpen(false);
      setBranchId("");
      setFacilityId("");
      setSelectedTests([]);
      const refreshedParams = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (debouncedSearch.trim()) refreshedParams.set("search", debouncedSearch.trim());
      const refreshResponse = await fetch(`${API_URL}/api/patients?${refreshedParams}`, { credentials: "include" });
      if (refreshResponse.ok) {
        const refreshed = await refreshResponse.json();
        setPatients(Array.isArray(refreshed.data) ? refreshed.data : Array.isArray(refreshed) ? refreshed : []);
        setTotal(Number(refreshed.total || (Array.isArray(refreshed) ? refreshed.length : 0)));
      }
    } catch (submissionFailure) {
      toast.error("Unable to register patient", {
        description:
          submissionFailure instanceof Error
            ? submissionFailure.message
            : "An unexpected error occurred.",
      });
      setError(
        submissionFailure instanceof Error
          ? submissionFailure.message
          : "Unable to register patient",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <Breadcrumb />
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="animate-in fade-in slide-in-from-bottom-2 duration-400">
          <p className="text-sm font-medium text-blue-600">Front desk</p>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <UserRoundPlus className="h-7 w-7" />
            Patients
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Register patients and make test requests.
          </p>
        </div>
        <Dialog
          open={dialogOpen}
          onOpenChange={(open) => {
            if (open) {
              setDialogOpen(true);
              setError("");
            } else {
              closeRegistrationDialog();
            }
          }}
        >
          <DialogTrigger asChild>
            <Button className="gap-2 cursor-pointer">
              <Plus className="h-4 w-4" />
              New patient / request
            </Button>
          </DialogTrigger>
          <DialogContent 
          className="flex max-h-[88vh] flex-col overflow-hidden p-0 sm:max-w-3xl"
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          >
            <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
              <DialogHeader className="shrink-0 px-6 pt-6">
                <DialogTitle>
                  {patientMode === "existing"
                    ? "Existing patient test request"
                    : "New patient and test request"}
                </DialogTitle>
                <DialogDescription>
                  {patientMode === "existing"
                    ? "Search for an existing patient, then add investigations to a new request."
                    : "Capture patient details, the referring facility and requested investigations."}
                </DialogDescription>
              </DialogHeader>
              <div className="mx-6 grid shrink-0 grid-cols-2 gap-2 rounded-lg bg-muted p-1">
                <Button
                  type="button"
                  size="sm"
                  variant={patientMode === "existing" ? "default" : "ghost"}
                  className="cursor-pointer"
                  onClick={() => {
                    setPatientMode("existing");
                    setSelectedExistingPatientId("");
                    setIsInsured(false);
                    setError("");
                  }}
                >
                  Existing patient
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={patientMode === "new" ? "default" : "ghost"}
                  className="cursor-pointer"
                  onClick={() => {
                    setPatientMode("new");
                    setSelectedExistingPatientId("");
                    setIsInsured(false);
                    setError("");
                  }}
                >
                  New patient
                </Button>
              </div>
              <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto px-6 py-5 lg:grid-cols-[1fr_0.9fr]">
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3">
                    <div className="space-y-2">
                      <Label>Branch</Label>
                      <BranchSelect
                        branches={branches}
                        value={branchId}
                        onChange={setBranchId}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Referring facility</Label>
                      <FacilitySelect
                        facilities={facilities}
                        value={facilityId}
                        onChange={setFacilityId}
                      />
                    </div>
                    <ClinicianSelect clinicians={clinicians} value={clinicianId} onChange={setClinicianId} />
                  </div>
                  {patientMode === "existing" ? (
                    <>
                      <ExistingPatientSearch
                        patients={patients}
                        value={selectedExistingPatientId}
                        onChange={(patientId) => {
                          setSelectedExistingPatientId(patientId);
                          const selected = patients.find((patient) => patient.id === patientId);
                          setIsInsured(Boolean(selected?.isInsured));
                        }}
                      />
                      {selectedExistingPatientId &&
                        (() => {
                          const selected = patients.find(
                            (patient) =>
                              patient.id === selectedExistingPatientId,
                          );
                          return selected ? (
                            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                              <p className="font-medium">
                                {selected.firstName} {selected.lastName}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {selected.patientNumber}
                                {selected.phone ? ` · ${selected.phone}` : ""}
                                {selected.nhisNumber
                                  ? ` · NHIS ${selected.nhisNumber}`
                                  : ""}
                              </p>
                            </div>
                          ) : null;
                        })()}
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <Field name="firstName" label="First name" required />
                        <Field name="lastName" label="Last name" required />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Field
                          name="dateOfBirth"
                          label="Date of birth"
                          type="date"
                        />
                        <div className="space-y-2">
                          <Label>Gender</Label>
                          <Select name="gender">
                            <SelectTrigger>
                              <SelectValue placeholder="Select gender" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="female">Female</SelectItem>
                              <SelectItem value="male">Male</SelectItem>
                              <SelectItem value="other">Other</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Field name="phone" label="Phone" />
                        <Field
                          name="email"
                          label="Email"
                          type="email"
                          required
                          defaultValue={DEFAULT_PATIENT_EMAIL}
                        />
                      </div>
                      <Field name="address" label="Address" />
                      <Field name="notes" label="Clinical notes" />
                    </>
                  )}
                  <div
                    key={`main-insurance-${selectedExistingPatientId || "new"}-${isInsured}`}
                    className="space-y-3 rounded-lg border p-4"
                  >
                    <div className="space-y-2">
                      <Label>Patient insurance</Label>
                      <input type="hidden" name="isInsured" value={String(isInsured)} />
                      <Select
                        value={isInsured ? "insured" : "non_insured"}
                        onValueChange={(value) => setIsInsured(value === "insured")}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="non_insured">Non-insured patient</SelectItem>
                          <SelectItem value="insured">Insured patient</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {isInsured && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Field
                          name="nhisNumber"
                          label="NHIS number"
                          required
                          defaultValue={
                            patients.find((patient) => patient.id === selectedExistingPatientId)?.nhisNumber || ""
                          }
                        />
                        <div className="space-y-2">
                          <Label>NHIS status</Label>
                          <Select
                            name="nhisStatus"
                            required
                            defaultValue={
                              patients.find((patient) => patient.id === selectedExistingPatientId)?.nhisStatus
                            }
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Select status" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="active">Active</SelectItem>
                              <SelectItem value="inactive">Inactive</SelectItem>
                              <SelectItem value="not_eligible">Not eligible</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <Field name="claimCheckCode" label="Claims Check Code (CCC)" required />
                      </div>
                    )}
                  </div>
                </div>

                <Card className="border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">
                      Requested investigations
                    </CardTitle>
                    <CardDescription>
                      Select tests for this patient.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="relative mb-3">
                      <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        className="pl-9"
                        placeholder="Search investigations..."
                        value={investigationSearch}
                        onChange={(event) =>
                          setInvestigationSearch(event.target.value)
                        }
                      />
                    </div>
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {filteredInvestigations.length === 0 ? (
                        <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                          No investigations match your search.
                        </p>
                      ) : (
                        filteredInvestigations.map((test) => (
                          <label
                            key={test.id}
                            className="flex cursor-pointer items-center gap-3 rounded-lg border bg-background p-3 transition-colors hover:bg-muted/60"
                          >
                            <Checkbox
                              checked={selectedTests.includes(test.id)}
                              onCheckedChange={(checked) =>
                                toggleTest(test.id, checked === true)
                              }
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium">{test.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {test.code}
                                {test.specimenType
                                  ? ` · ${test.specimenType}`
                                  : ""}
                              </p>
                            </div>
                            <span className="text-sm font-semibold">
                              GH₵{" "}
                              {getInvestigationCharge(test).toFixed(2)}
                            </span>
                          </label>
                        ))
                      )}
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t pt-4">
                      <span className="text-sm text-muted-foreground">
                        Applicable charge
                      </span>
                      <span className="text-xl font-semibold text-blue-700 dark:text-blue-400">
                        GH₵ {charge.toFixed(2)}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>
              {error && (
                <p className="mx-6 mb-4 shrink-0 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}
              <DialogFooter className="shrink-0 border-t px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  className="cursor-pointer"
                  onClick={closeRegistrationDialog}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving} className="cursor-pointer">
                  {saving
                    ? "Processing..."
                    : patientMode === "existing"
                    ? "Create request for existing patient"
                    : "Register and create request"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>

      {success && (
        <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
          <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" />
          <div className="flex-1">
            <p className="font-medium">
              {success.operation === "registered"
                ? "Patient registered successfully"
                : "Laboratory request created successfully"}
            </p>
            <p className="text-muted-foreground">
              {success.patientNumber} · Request {success.orderNumber} · Charge
              GH₵ {Number(success.totalAmount).toFixed(2)}
            </p>
          </div>
          <Button size="sm" variant="outline" className="cursor-pointer" onClick={() => setSuccess(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <Dialog
        open={requestDialogOpen}
        onOpenChange={(open) => {
          requestDialogGeneration.current += 1;
          setRequestDialogOpen(open);
          if (!open) {
            setSelectedTests([]);
            setInvestigationSearch("");
            setRequestBranchId("");
            setRequestFacilityId("");
            setRequestIsInsured(false);
            setError("");
          }
        }}
      >
        <DialogContent 
        className="flex max-h-[88vh] flex-col overflow-hidden p-0 sm:max-w-2xl"
        onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
        >
          <form
            onSubmit={submitExistingRequest}
            className="flex min-h-0 flex-1 flex-col"
          >
            <DialogHeader className="shrink-0 px-6 pt-6">
              <DialogTitle>Request investigations</DialogTitle>
              <DialogDescription>
                {requestPatient
                  ? `Create a laboratory request for ${requestPatient.firstName} ${requestPatient.lastName} (${requestPatient.patientNumber}).`
                  : "Select investigations for this patient."}
              </DialogDescription>
            </DialogHeader>
            <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Branch</Label>
                  <BranchSelect
                    branches={branches}
                    value={requestBranchId}
                    onChange={setRequestBranchId}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Referring facility</Label>
                  <FacilitySelect
                    facilities={facilities}
                    value={requestFacilityId}
                    onChange={setRequestFacilityId}
                  />
                </div>
                <ClinicianSelect clinicians={clinicians} value={clinicianId} onChange={setClinicianId} />
              </div>
              <div
                key={`request-insurance-${requestPatient?.id || "none"}-${requestIsInsured}`}
                className="space-y-3 rounded-lg border p-4"
              >
                <div className="space-y-2">
                  <Label>Patient insurance</Label>
                  <Select
                    value={requestIsInsured ? "insured" : "non_insured"}
                    onValueChange={(value) => setRequestIsInsured(value === "insured")}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="non_insured">Non-insured patient</SelectItem>
                      <SelectItem value="insured">Insured patient</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {requestIsInsured && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field
                      name="nhisNumber"
                      label="NHIS number"
                      required
                      defaultValue={requestPatient?.nhisNumber || ""}
                    />
                    <div className="space-y-2">
                      <Label>NHIS status</Label>
                      <Select name="nhisStatus" required defaultValue={requestPatient?.nhisStatus}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="inactive">Inactive</SelectItem>
                          <SelectItem value="not_eligible">Not eligible</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Field name="claimCheckCode" label="Claims Check Code (CCC)" required />
                  </div>
                )}
              </div>
              <Card className="border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Investigations</CardTitle>
                  <CardDescription>
                    Search and select tests for this request.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="relative mb-3">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      className="pl-9"
                      placeholder="Search investigations..."
                      value={investigationSearch}
                      onChange={(event) =>
                        setInvestigationSearch(event.target.value)
                      }
                    />
                  </div>
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {filteredInvestigations.length === 0 ? (
                      <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                        No investigations match your search.
                      </p>
                    ) : (
                      filteredInvestigations.map((test) => (
                        <label
                          key={test.id}
                          className="flex cursor-pointer items-center gap-3 rounded-lg border bg-background p-3 transition-colors hover:bg-muted/60"
                        >
                          <Checkbox
                            checked={selectedTests.includes(test.id)}
                            onCheckedChange={(checked) =>
                              toggleTest(test.id, checked === true)
                            }
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{test.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {test.gdrgCode || test.code || "Investigation"}
                              {test.specimenType
                                ? ` · ${test.specimenType}`
                                : ""}
                            </p>
                          </div>
                          <span className="text-sm font-semibold">
                            GH₵{" "}
                            {getInvestigationCharge(test).toFixed(2)}
                          </span>
                        </label>
                      ))
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t pt-4">
                    <span className="text-sm text-muted-foreground">
                      Applicable charge
                    </span>
                    <span className="text-xl font-semibold text-blue-700 dark:text-blue-400">
                      GH₵ {charge.toFixed(2)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>
            {error && (
              <p className="mx-6 mb-4 shrink-0 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter className="shrink-0 border-t px-6 py-4">
              <Button
                type="button"
                variant="outline"
                className="cursor-pointer"
                onClick={() => {
                  requestDialogGeneration.current += 1;
                  setRequestDialogOpen(false);
                  setSelectedTests([]);
                  setInvestigationSearch("");
                  setError("");
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving} className="cursor-pointer">
                {saving ? "Creating request..." : "Create laboratory request"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editDialogOpen}
        onOpenChange={(open) => {
          if (open) {
            setEditDialogOpen(true);
            setEditingError("");
            return;
          }
          closeEditPatientDialog();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <form onSubmit={submitPatientUpdate} className="space-y-5">
            <DialogHeader>
              <DialogTitle>Edit patient details</DialogTitle>
              <DialogDescription>
                Update demographic and insurance details for this patient.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label>Branch</Label>
                <BranchSelect
                  branches={branches}
                  value={editingBranchId}
                  onChange={setEditingBranchId}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Referring facility</Label>
                <FacilitySelect
                  facilities={facilities}
                  value={editingFacilityId}
                  onChange={setEditingFacilityId}
                />
              </div>
              <Field name="firstName" label="First name" required defaultValue={editingPatient?.firstName || ""} />
              <Field name="lastName" label="Last name" required defaultValue={editingPatient?.lastName || ""} />
              <Field
                name="dateOfBirth"
                label="Date of birth"
                type="date"
                defaultValue={formatDateForInput(editingPatient?.dateOfBirth)}
              />
              <div className="space-y-2">
                <Label>Gender</Label>
                <Select value={editingGender || "unspecified"} onValueChange={(value) => setEditingGender(value === "unspecified" ? "" : value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select gender" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unspecified">Unspecified</SelectItem>
                    <SelectItem value="female">Female</SelectItem>
                    <SelectItem value="male">Male</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Field name="phone" label="Phone" defaultValue={editingPatient?.phone || ""} />
              <Field
                name="email"
                label="Email"
                type="email"
                required
                defaultValue={editingPatient?.email || ""}
              />
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="address">Address</Label>
                <Input id="address" name="address" defaultValue={editingPatient?.address || ""} />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border p-4">
              <div className="space-y-2">
                <Label>Patient insurance</Label>
                <Select
                  value={editingIsInsured ? "insured" : "non_insured"}
                  onValueChange={(value) => {
                    const insured = value === "insured";
                    setEditingIsInsured(insured);
                    if (insured) {
                      setEditingNhisStatus((current) => current || "active");
                    } else {
                      setEditingNhisStatus("");
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="non_insured">Non-insured patient</SelectItem>
                    <SelectItem value="insured">Insured patient</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {editingIsInsured && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field name="nhisNumber" label="NHIS number" required defaultValue={editingPatient?.nhisNumber || ""} />
                  <div className="space-y-2">
                    <Label>NHIS status</Label>
                    <Select value={editingNhisStatus} onValueChange={setEditingNhisStatus}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="inactive">Inactive</SelectItem>
                        <SelectItem value="not_eligible">Not eligible</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>

            {editingError && (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {editingError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" className="cursor-pointer" onClick={closeEditPatientDialog}>
                Cancel
              </Button>
              <Button type="submit" className="cursor-pointer" disabled={updatingPatient}>
                {updatingPatient ? "Saving..." : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {loadError && (
        <div className="flex items-center justify-between rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}

      <Card className="animate-in fade-in slide-in-from-bottom-2 duration-500">
        <CardHeader className="border-b">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Patient records</CardTitle>
              <CardDescription>{total} patient(s)</CardDescription>
            </div>
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search patients..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              Loading patients...
            </div>
          ) : filteredPatients.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              No patient records found
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Patient</TableHead>
                  <TableHead>Patient number</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>NHIS</TableHead>
                  <TableHead>Registered</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPatients.map((patient) => (
                  <TableRow key={patient.id}>
                    <TableCell className="font-medium">
                      {patient.firstName} {patient.lastName}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{patient.patientNumber}</Badge>
                    </TableCell>
                    <TableCell>{patient.phone || "—"}</TableCell>
                    <TableCell>{patient.nhisNumber || "—"}</TableCell>
                    <TableCell>
                      {new Date(patient.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="cursor-pointer"
                          onClick={() => openEditPatient(patient)}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="cursor-pointer"
                          onClick={() => openExistingRequest(patient)}
                        >
                          Request tests
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>

        <div className="border-t px-4 py-3">
          <DataTablePagination
            currentPage={page}
            pageCount={Math.max(1, Math.ceil(total / pageSize))}
            setCurrentPage={setPage}
            pageSize={pageSize}
            setPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            total={total}
          />
        </div>
      </Card>
    </div>
  );
}

function Field({
  name,
  label,
  type = "text",
  required = false,
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  defaultValue?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type={type} required={required} defaultValue={defaultValue} />
    </div>
  );
}

function ClinicianSelect({
  clinicians,
  value,
  onChange,
}: {
  clinicians: Clinician[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = clinicians.find((clinician) => clinician.id === value);
  const filtered = clinicians.filter((clinician) =>
    `${clinician.name} ${clinician.phone || ""} ${clinician.email || ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-2">
      <Label>Referring clinician <span className="text-destructive">*</span></Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between">
            {selected ? selected.name : "Search and select clinician"}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput placeholder="Search clinician name, phone or email..." value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>No clinician found.</CommandEmpty>
              <CommandGroup>
                {filtered.map((clinician) => (
                  <CommandItem key={clinician.id} value={clinician.id} onSelect={() => { onChange(clinician.id); setOpen(false); }}>
                    <Check className={`mr-2 h-4 w-4 ${clinician.id === value ? "opacity-100" : "opacity-0"}`} />
                    <div>
                      <div>{clinician.name}</div>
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

function FacilitySelect({
  facilities,
  value,
  onChange,
}: {
  facilities: Facility[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = facilities.find((facility) => facility.id === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between"
        >
          {selected
            ? `${selected.name}${selected.code ? ` — ${selected.code}` : ""}`
            : "Select facility"}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) p-0"
        align="start"
      >
        <Command>
          <CommandInput placeholder="Search referring facilities..." />
          <CommandList>
            <CommandEmpty>No facility found.</CommandEmpty>
            <CommandGroup>
              {facilities.map((facility) => (
                <CommandItem
                  key={facility.id}
                  value={`${facility.name} ${facility.code || ""}`}
                  onSelect={() => {
                    onChange(facility.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={`mr-2 h-4 w-4 ${
                      facility.id === value ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  {facility.name}
                  {facility.code ? ` — ${facility.code}` : ""}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function BranchSelect({
  branches,
  value,
  onChange,
}: {
  branches: Branch[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = branches.find((branch) => branch.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between"
        >
          {selected
            ? `${selected.name}${selected.code ? ` — ${selected.code}` : ""}`
            : "Select branch"}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command>
          <CommandInput placeholder="Search branches..." />
          <CommandList>
            <CommandEmpty>No branch found.</CommandEmpty>
            <CommandGroup>
              {branches.map((branch) => (
                <CommandItem
                  key={branch.id}
                  value={branch.id}
                  keywords={[branch.name, branch.code || ""]}
                  onSelect={() => {
                    onChange(branch.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={`mr-2 h-4 w-4 ${
                      branch.id === value ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  {branch.name}
                  {branch.code ? ` — ${branch.code}` : ""}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ExistingPatientSearch({
  patients,
  value,
  onChange,
}: {
  patients: Patient[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = patients.find((patient) => patient.id === value);
  const filtered = patients.filter((patient) =>
    `${patient.firstName} ${patient.lastName} ${patient.patientNumber} ${
      patient.phone || ""
    } ${patient.nhisNumber || ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between"
        >
          {selected
            ? `${selected.firstName} ${selected.lastName} — ${selected.patientNumber}`
            : "Search existing patient"}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) p-0"
        align="start"
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search name, patient number, phone or NHIS..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>No patient found.</CommandEmpty>
            <CommandGroup>
              {filtered.map((patient) => (
                <CommandItem
                  key={patient.id}
                  value={patient.id}
                  onSelect={() => {
                    onChange(patient.id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={`mr-2 h-4 w-4 ${
                      patient.id === value ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  <div>
                    <p className="font-medium">
                      {patient.firstName} {patient.lastName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {patient.patientNumber}
                      {patient.phone ? ` · ${patient.phone}` : ""}
                    </p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
