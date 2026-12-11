import { Authenticated, Refine, useGetIdentity, type AccessControlProvider } from "@refinedev/core";
import { DevtoolsPanel, DevtoolsProvider } from "@refinedev/devtools";
import { RefineKbar, RefineKbarProvider } from "@refinedev/kbar";
import routerProvider, {
  DocumentTitleHandler,
  UnsavedChangesNotifier,
} from "@refinedev/react-router";
import { BrowserRouter, Outlet, Route, Routes } from "react-router";
import {
  BarChart3,
  Building,
  Building2,
  ClipboardList,
  FlaskConical,
  Microscope,
  Stethoscope,
  ShieldCheck,
  UserCog,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";

import "./App.css";
import { ErrorComponent } from "./components/refine-ui/layout/error-component";
import { Layout } from "./components/refine-ui/layout/layout";
import { Toaster } from "./components/refine-ui/notification/toaster";
import { useNotificationProvider } from "./components/refine-ui/notification/use-notification-provider";
import { ThemeProvider } from "./components/refine-ui/theme/theme-provider";
import { Dashboard } from "./pages/dashboard/dashboard";
import { LaboratoryWorkspace } from "./pages/dashboard/workspace";
import { PatientsPage } from "./pages/patients/patients";
import { ReferringFacilitiesPage } from "./pages/facilities/referring-facilities";
import { LaboratoryProfilePage } from "./pages/setup/laboratory-profile";
import { CliniciansPage } from "./pages/clinicians/clinicians";
import HostingRenewal from "./pages/hosting-renewal/hosting";
import HostingCriticalInfoModal from "./components/HostingCriticalInfoModal";
import { InvestigationsPage } from "./pages/investigations/investigations";
import { ReportsPage } from "./pages/reports/reports";
import { BranchesPage } from "./pages/branches/branches";
import { Login } from "./pages/login";
import { authProvider } from "./providers/auth";
import { API_URL } from "./providers/constants";
import { dataProvider } from "./providers/data";

function LoadingWorkspace() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <div className="text-center">
        <img src="/conical_flask.gif" alt="Conical Flask" className="mx-auto h-30 w-30 rounded-full" />
        <h1 className="mt-4 text-xl font-semibold">Loading workspace...</h1>
        <p className="mt-2 text-sm text-muted-foreground">Hold on tight</p>
      </div>
    </div>
  );
}

type RouteIdentity = { role?: "admin" | "frontdesk" | "account" | "technician" | "doctor" };

function ResourceGuard({
  resource,
  section,
}: {
  resource: "patients" | "orders" | "investigations" | "facilities" | "branches" | "clinicians" | "laboratory-profile" | "users" | "reports" | "claims";
  section: "patients" | "orders" | "investigations" | "facilities" | "users" | "reports" | "claims";
}) {
  const { data: identity } = useGetIdentity<RouteIdentity>();
  const role = identity?.role;
  const allowed =
    role === "admin" ||
    (resource === "patients" && role === "frontdesk") ||
    (resource === "orders" && ["frontdesk", "account", "technician"].includes(role || "")) ||
    (resource === "investigations" && ["frontdesk", "technician"].includes(role || "")) ||
    (resource === "reports" && ["admin", "doctor", "account"].includes(role || ""));
  if (allowed && resource === "patients") {
    return <PatientsPage />;
  }
  if (allowed && resource === "facilities") {
    return <ReferringFacilitiesPage />;
  }
  if (allowed && resource === "branches") {
    return <BranchesPage />;
  }
  if (allowed && resource === "clinicians") {
    return <CliniciansPage />;
  }
  if (allowed && resource === "laboratory-profile") {
    return <LaboratoryProfilePage />;
  }
  if (allowed && resource === "investigations") {
    return <InvestigationsPage canWrite={role === "admin"} />;
  }
  if (allowed && resource === "reports") {
    return <ReportsPage />;
  }
  return allowed ? <LaboratoryWorkspace section={section} /> : <LoadingWorkspace />;
}

const accessControlProvider: AccessControlProvider = {
  can: async ({ resource, action }) => {
    try {
      const identity = await authProvider.getIdentity?.({});
      const role = (identity as { role?: string } | undefined)?.role;
      if (!role) return { can: false };
      if (role === "admin") {
        return { can: true };
      }
      if (resource === "dashboard" && action === "list") return { can: true };
      if (resource === "patients" && action === "list") return { can: role === "frontdesk" };
      if (resource === "patients" && action === "create") return { can: role === "frontdesk" };
      if (resource === "orders" && action === "list") return { can: ["frontdesk", "account", "technician"].includes(role) };
      if (resource === "orders" && action === "create") return { can: role === "frontdesk" };
      if (resource === "orders" && action === "edit") return { can: ["account", "technician"].includes(role) };
      if (resource === "investigations" && action === "list") return { can: ["frontdesk", "technician"].includes(role) };
      if (resource === "reports" && action === "list") return { can: ["admin", "doctor", "account"].includes(role) };
      if (resource === "clinicians") return { can: role === "admin" };
      if (resource === "branches") return { can: role === "admin" };
      if (resource === "claims") return { can: false };
      if (resource === "laboratory-profile") return { can: false };
      if (resource === "facilities" || resource === "users") return { can: false };
      if (resource === "laboratory-profile" && action === "list") return { can: role === "admin" };
      return { can: false };
    } catch {
      return { can: false };
    }
  },
};

function App() {
  const [appTitle, setAppTitle] = useState("Encarta Lab Manager");

  useEffect(() => {
    let active = true;

    void fetch(`${API_URL}/api/laboratory-profile`, { credentials: "include" })
      .then(async (response) => {
        if (!response.ok) return;
        const profile = await response.json().catch(() => null) as { name?: unknown } | null;
        const name = typeof profile?.name === "string" ? profile.name.trim() : "";
        if (active && name) setAppTitle(name);
      })
      .catch((error) => {
        console.error("Unable to load facility profile name:", error);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <BrowserRouter>
      <RefineKbarProvider>
        <ThemeProvider>
          <DevtoolsProvider>
            <Refine
              authProvider={authProvider}
              accessControlProvider={accessControlProvider}
              dataProvider={dataProvider}
              notificationProvider={useNotificationProvider()}
              routerProvider={routerProvider}
              resources={[
                { name: "dashboard", list: "/", meta: { label: "Dashboard", icon: <FlaskConical /> } },
                { name: "patients", list: "/patients", meta: { label: "Patients", icon: <Users /> } },
                { name: "orders", list: "/orders", meta: { label: "Lab Orders", icon: <ClipboardList /> } },
                { name: "investigations", list: "/investigations", meta: { label: "Investigations", icon: <Microscope /> } },
                { name: "facilities", list: "/facilities", meta: { label: "Referring Facilities", icon: <Building2 /> } },
                { name: "branches", list: "/branches", meta: { label: "Branches", icon: <Building /> } },
                { name: "clinicians", list: "/clinicians", meta: { label: "Clinicians", icon: <Stethoscope /> } },
                { name: "laboratory-profile", list: "/laboratory-profile", meta: { label: "Laboratory Profile", icon: <Building2 /> } },
                { name: "users", list: "/users", meta: { label: "User Management", icon: <UserCog />, canDelete: false } },
                { name: "reports", list: "/reports", meta: { label: "Reports", icon: <BarChart3 /> } },
                { name: "claims", list: "/claims", meta: { label: "NHIA Claims", icon: <ShieldCheck /> } },
              ]}
              options={{
                syncWithLocation: true,
                warnWhenUnsavedChanges: true,
                title: { text: appTitle, icon: <FlaskConical /> },
                projectId: "PzJ7xv-V7qSg0-jCeiFi",
              }}
            >
              <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/hosting-renewal" element={<HostingRenewal />} />
                <Route
                  element={
                    <Authenticated key="lab-dashboard" redirectOnFail="/login">
                      <Layout>
                        <>
                          <HostingCriticalInfoModal />
                          <Outlet />
                        </>
                      </Layout>
                    </Authenticated>
                  }
                >
                  <Route index element={<Dashboard />} />
                  <Route path="/patients" element={<ResourceGuard resource="patients" section="patients" />} />
                  <Route path="/orders" element={<ResourceGuard resource="orders" section="orders" />} />
                  <Route path="/investigations" element={<ResourceGuard resource="investigations" section="investigations" />} />
                  <Route path="/facilities" element={<ResourceGuard resource="facilities" section="facilities" />} />
                  <Route path="/branches" element={<ResourceGuard resource="branches" section="facilities" />} />
                  <Route path="/clinicians" element={<CliniciansPage />} />
                  <Route path="/laboratory-profile" element={<ResourceGuard resource="laboratory-profile" section="facilities" />} />
                  <Route path="/users" element={<ResourceGuard resource="users" section="users" />} />
                  <Route path="/reports" element={<ResourceGuard resource="reports" section="reports" />} />
                  <Route path="/claims" element={<ResourceGuard resource="claims" section="claims" />} />
                  <Route path="*" element={<ErrorComponent />} />
                </Route>
              </Routes>
              <Toaster />
              <RefineKbar />
              <UnsavedChangesNotifier />
              <DocumentTitleHandler
                handler={({ resource }) =>
                  resource?.meta?.label ? `${resource.meta.label} | ${appTitle}` : appTitle
                }
              />
            </Refine>
            <DevtoolsPanel />
          </DevtoolsProvider>
        </ThemeProvider>
      </RefineKbarProvider>
    </BrowserRouter>
  );
}

export default App;
