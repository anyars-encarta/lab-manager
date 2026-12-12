import { useEffect, useRef, useState } from "react";
import { Building, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Breadcrumb } from "@/components/refine-ui/layout/breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataTablePagination } from "@/components/refine-ui/data-table/data-table-pagination";
import { toast } from "sonner";

import { API_URL } from "@/providers/constants";

type Branch = {
  id: string;
  name: string;
  code: string;
  address?: string;
  phone?: string;
  email?: string;
  active: boolean;
  createdAt: string;
};

const emptyBranch = {
  name: "",
  code: "",
  address: "",
  phone: "",
  email: "",
  active: true,
};

export function BranchesPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [editing, setEditing] = useState<Branch | null>(null);
  const [form, setForm] = useState(emptyBranch);
  const [originalForm, setOriginalForm] = useState(emptyBranch);
  const generation = useRef(0);

  const load = async (loadPage = page, loadSearch = debouncedSearch) => {
    const request = ++generation.current;
    setLoading(true);
    setLoadError("");
    try {
      const params = new URLSearchParams({ page: String(loadPage), pageSize: String(pageSize) });
      if (loadSearch.trim()) params.set("search", loadSearch.trim());
      const response = await fetch(`${API_URL}/api/branches?${params}`, { credentials: "include" });
      if (!response.ok) throw new Error(`Unable to load branches (${response.status})`);
      const data = await response.json();
      if (request !== generation.current) return;
      const rows = Array.isArray(data.data) ? data.data : [];
      const nextTotal = Number(data.total || 0);
      setBranches(rows);
      setTotal(nextTotal);
      const lastPage = Math.max(1, Math.ceil(nextTotal / pageSize));
      if (loadPage > lastPage) {
        setPage(lastPage);
        await load(lastPage, loadSearch);
      }
    } catch (error) {
      if (request === generation.current) {
        setBranches([]);
        setLoadError(error instanceof Error ? error.message : "Unable to load branches");
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  };

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    void load(page, debouncedSearch);
  }, [page, pageSize, debouncedSearch]);

  const openCreate = () => {
    if (saving) return;
    setEditing(null);
    setForm(emptyBranch);
    setOriginalForm(emptyBranch);
    setSubmissionError("");
    setDialogOpen(true);
  };

  const openEdit = (branch: Branch) => {
    if (saving) return;
    const nextForm = {
      name: branch.name || "",
      code: branch.code || "",
      address: branch.address || "",
      phone: branch.phone || "",
      email: branch.email || "",
      active: branch.active,
    };
    setEditing(branch);
    setForm(nextForm);
    setOriginalForm(nextForm);
    setSubmissionError("");
    setDialogOpen(true);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSubmissionError("");
    try {
      const payload: Record<string, unknown> = {};
      for (const key of ["name", "code", "address", "phone", "email", "active"] as const) {
        if (form[key] !== originalForm[key]) {
          payload[key] = form[key];
        }
      }
      const response = await fetch(
        editing ? `${API_URL}/api/branches/${editing.id}` : `${API_URL}/api/branches`,
        {
          method: editing ? "PATCH" : "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(editing ? payload : form),
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Unable to save branch");
      toast.success(editing ? "Branch updated" : "Branch created", {
        description: `${form.name} was saved successfully.`,
      });
      setDialogOpen(false);
      await load();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to save branch";
      setSubmissionError(message);
      toast.error("Unable to save branch", { description: message });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (branch: Branch) => {
    if (!window.confirm(`Delete ${branch.name}?`)) return;
    try {
      const response = await fetch(`${API_URL}/api/branches/${branch.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "Unable to delete branch");
      }
      toast.success("Branch deleted");
      await load(page, debouncedSearch);
    } catch (error) {
      toast.error("Unable to delete branch", {
        description: error instanceof Error ? error.message : "An unexpected error occurred",
      });
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <Breadcrumb />
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-blue-600">Setup</p>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <Building className="h-7 w-7" />
            Branches
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage all laboratory branch locations.</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button className="cursor-pointer gap-2" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Add branch
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-lg">
            <form onSubmit={submit}>
              <DialogHeader>
                <DialogTitle>{editing ? "Edit branch" : "Add branch"}</DialogTitle>
                <DialogDescription>Enter the branch details below.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-5">
                <Field label="Branch name" value={form.name} onChange={(value) => setForm((current) => ({ ...current, name: value }))} required />
                <Field label="Branch code" value={form.code} onChange={(value) => setForm((current) => ({ ...current, code: value }))} required />
                <Field label="Address" value={form.address} onChange={(value) => setForm((current) => ({ ...current, address: value }))} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Phone" value={form.phone} onChange={(value) => setForm((current) => ({ ...current, phone: value }))} />
                  <Field label="Email" type="email" value={form.email} onChange={(value) => setForm((current) => ({ ...current, email: value }))} />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.active}
                    onCheckedChange={(checked) => setForm((current) => ({ ...current, active: checked === true }))}
                  />
                  Active branch
                </label>
              </div>
              {submissionError && (
                <p className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {submissionError}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={saving} className="cursor-pointer">{saving ? "Saving..." : "Save branch"}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>

      {loadError && (
        <div className="flex items-center justify-between rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          <span>{loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle>Branch records</CardTitle>
              <CardDescription>{total} branch(es)</CardDescription>
            </div>
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search branches..." value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">Loading branches...</div>
          ) : branches.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">No branches found</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Branch</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-24 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {branches.map((branch) => (
                  <TableRow key={branch.id}>
                    <TableCell>
                      <div className="font-medium">{branch.name}</div>
                      {branch.address ? <div className="text-xs text-muted-foreground">{branch.address}</div> : null}
                    </TableCell>
                    <TableCell><Badge variant="outline">{branch.code}</Badge></TableCell>
                    <TableCell>{branch.phone || "—"}</TableCell>
                    <TableCell>{branch.email || "—"}</TableCell>
                    <TableCell>
                      <Badge variant={branch.active ? "default" : "secondary"}>
                        {branch.active ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="cursor-pointer" onClick={() => openEdit(branch)} aria-label={`Edit ${branch.name}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="cursor-pointer" onClick={() => remove(branch)} aria-label={`Delete ${branch.name}`}>
                          <Trash2 className="h-4 w-4 text-destructive" />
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
  label,
  value,
  onChange,
  type = "text",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={value} required={required} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}
