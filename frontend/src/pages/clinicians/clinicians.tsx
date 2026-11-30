import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, Pencil, Plus, Search, Stethoscope, Trash2 } from "lucide-react";
import { Breadcrumb } from "@/components/refine-ui/layout/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTablePagination } from "@/components/refine-ui/data-table/data-table-pagination";
import { toast } from "sonner";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

type Clinician = {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  facilityId?: string;
  facility?: { id: string; name: string; code?: string } | null;
  active: boolean;
  createdAt: string;
};

const emptyForm = { name: "", phone: "", email: "", facilityId: "", active: true };

export function CliniciansPage() {
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [facilities, setFacilities] = useState<Array<{ id: string; name: string; code?: string }>>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Clinician | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const generation = useRef(0);

  const load = async () => {
    const request = ++generation.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...(debouncedSearch ? { search: debouncedSearch } : {}) });
      const response = await fetch(`${API_URL}/api/clinicians?${params}`, { credentials: "include" });
      if (!response.ok) throw new Error(`Unable to load clinicians (${response.status})`);
      const data = await response.json();
      if (request !== generation.current) return;
      setClinicians(Array.isArray(data.data) ? data.data : []);
      setTotal(Number(data.total || 0));
    } catch (loadError) {
      if (request === generation.current) {
        setClinicians([]);
        setError(loadError instanceof Error ? loadError.message : "Unable to load clinicians");
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 250);
    return () => window.clearTimeout(timeout);
  }, [search]);
  useEffect(() => { void load(); }, [page, pageSize, debouncedSearch]);
  useEffect(() => {
    void fetch(`${API_URL}/api/facilities`, { credentials: "include" })
      .then((response) => response.ok ? response.json() : [])
      .then((data) => setFacilities(Array.isArray(data) ? data : Array.isArray(data.data) ? data.data : []))
      .catch(() => setFacilities([]));
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setDialogOpen(true);
  };

  const openEdit = (clinician: Clinician) => {
    setEditing(clinician);
    setForm({
      name: clinician.name,
      phone: clinician.phone || "",
      email: clinician.email || "",
      facilityId: clinician.facilityId || clinician.facility?.id || "",
      active: clinician.active,
    });
    setError("");
    setDialogOpen(true);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    if (!form.facilityId) {
      setError("Select the referring facility.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(
        editing ? `${API_URL}/api/clinicians/${editing.id}` : `${API_URL}/api/clinicians`,
        {
          method: editing ? "PATCH" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(form),
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Unable to save clinician");
      toast.success(editing ? "Clinician updated" : "Clinician created", { description: `${form.name} was saved successfully.` });
      setDialogOpen(false);
      await load();
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : "Unable to save clinician";
      setError(message);
      toast.error("Unable to save clinician", { description: message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (clinician: Clinician) => {
    if (!window.confirm(`Delete ${clinician.name}?`)) return;
    try {
      const response = await fetch(`${API_URL}/api/clinicians/${clinician.id}`, { method: "DELETE", credentials: "include" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "Unable to delete clinician");
      }
      toast.success("Clinician deleted");
      await load();
    } catch (deleteError) {
      toast.error("Unable to delete clinician", { description: deleteError instanceof Error ? deleteError.message : "An unexpected error occurred" });
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <Breadcrumb />
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-blue-600">Setup</p>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight"><Stethoscope className="h-7 w-7" />Clinicians</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage referring clinicians and their contact details.</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild><Button className="gap-2" onClick={openCreate}><Plus className="h-4 w-4" />Add clinician</Button></DialogTrigger>
          <DialogContent className="sm:max-w-lg">
            <form onSubmit={submit}>
              <DialogHeader>
                <DialogTitle>{editing ? "Edit clinician" : "Add clinician"}</DialogTitle>
                <DialogDescription>Enter the clinician name and contact information.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-5">
                <div className="space-y-2"><Label htmlFor="clinician-name">Clinician name</Label><Input id="clinician-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required /></div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2"><Label htmlFor="clinician-phone">Telephone</Label><Input id="clinician-phone" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} /></div>
                  <div className="space-y-2"><Label htmlFor="clinician-email">Email</Label><Input id="clinician-email" type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} /></div>
                </div>
                <div className="space-y-2">
                  <Label>Referring facility</Label>
                  <FacilitySearch
                    facilities={facilities}
                    value={form.facilityId}
                    onChange={(facilityId) => setForm((current) => ({ ...current, facilityId }))}
                  />
                </div>
                <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.active} onCheckedChange={(checked) => setForm((current) => ({ ...current, active: checked === true }))} />Active clinician</label>
              </div>
              {error && <p className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={saving} className="cursor-pointer">{saving ? "Saving..." : "Save clinician"}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>
      <Card>
        <CardHeader><CardTitle>Clinician directory</CardTitle><CardDescription>Search clinicians by name, telephone, or email.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="relative max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search clinicians..." /></div>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Facility</TableHead><TableHead>Telephone</TableHead><TableHead>Email</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {loading ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Loading...</TableCell></TableRow> :
                  clinicians.length === 0 ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No clinicians found.</TableCell></TableRow> :
                  clinicians.map((clinician) => <TableRow key={clinician.id}><TableCell className="font-medium">{clinician.name}</TableCell><TableCell>{clinician.facility?.name || "—"}{clinician.facility?.code ? ` — ${clinician.facility.code}` : ""}</TableCell><TableCell>{clinician.phone || "—"}</TableCell><TableCell>{clinician.email || "—"}</TableCell><TableCell><Badge variant={clinician.active ? "default" : "secondary"}>{clinician.active ? "Active" : "Inactive"}</Badge></TableCell><TableCell className="text-right"><div className="flex justify-end gap-1"><Button variant="ghost" size="icon" onClick={() => openEdit(clinician)}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => remove(clinician)}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
          <DataTablePagination
            currentPage={page}
            pageCount={Math.max(1, Math.ceil(total / pageSize))}
            setCurrentPage={setPage}
            pageSize={pageSize}
            setPageSize={setPageSize}
            total={total}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function FacilitySearch({
  facilities,
  value,
  onChange,
}: {
  facilities: Array<{ id: string; name: string; code?: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = facilities.find((facility) => facility.id === value);
  const filtered = facilities.filter((facility) =>
    `${facility.name} ${facility.code || ""}`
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
            ? `${selected.name}${selected.code ? ` — ${selected.code}` : ""}`
            : "Search and select facility"}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Search facility name or code..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>No facility found.</CommandEmpty>
            <CommandGroup>
              {filtered.map((facility) => (
                <CommandItem
                  key={facility.id}
                  value={facility.id}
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
