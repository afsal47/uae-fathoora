import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import DashboardPage from './pages/DashboardPage';
import TenantsPage from './pages/TenantsPage';
import CompanyDetailsPage from './pages/CompanyDetailsPage';
import IntegrationsPage from './pages/IntegrationsPage';
import InvoicesPage from './pages/InvoicesPage';
import AspProvidersPage from './pages/AspProvidersPage';
import AspConnectionsPage from './pages/AspConnectionsPage';
import AspSubmissionsPage from './pages/AspSubmissionsPage';
import { RequireAdmin } from './components/RequireAdmin';
import LoginPage from './pages/LoginPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAdmin />}>
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="tenants" element={<TenantsPage />} />
            <Route path="companies/:tenantId" element={<CompanyDetailsPage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="asp-providers" element={<AspProvidersPage />} />
            <Route path="asp-connections" element={<AspConnectionsPage />} />
            <Route path="invoices" element={<InvoicesPage />} />
            <Route path="asp-submissions" element={<AspSubmissionsPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
