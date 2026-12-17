import { useEffect, useState } from "react";
import API from "../api";

const cellStyle = {
    border: "1px solid #ccc",
    padding: "6px 10px",
    textAlign: "left"
};

function SuperAdminDashboard() {
    const [organizations, setOrganizations] = useState([]);
    const [message, setMessage] = useState("");
    const [isError, setIsError] = useState(false);
    const [busy, setBusy] = useState(false);

    const [orgForm, setOrgForm] = useState({
        name: "",
        slug: "",
        voterLimit: "100",
        verificationMode: "PUBLIC_ELECTION"
    });

    const [adminTargetId, setAdminTargetId] = useState(null);
    const [adminForm, setAdminForm] = useState({
        name: "",
        email: "",
        password: ""
    });

    const showMessage = (text, error = false) => {
        setMessage(text);
        setIsError(error);
    };

    const errorText = (error, fallback) =>
        error.response?.data?.message || fallback;

    const loadOrganizations = async () => {
        try {
            const response = await API.get("/superadmin/organizations");
            setOrganizations(response.data.organizations || []);
        } catch (error) {
            showMessage(
                errorText(error, "Failed to load organizations"),
                true
            );
        }
    };

    useEffect(() => {
        loadOrganizations();
    }, []);

    const handleCreateOrganization = async (e) => {
        e.preventDefault();
        setBusy(true);

        try {
            const response = await API.post("/superadmin/organizations", {
                name: orgForm.name,
                slug: orgForm.slug,
                voterLimit: orgForm.voterLimit,
                verificationMode: orgForm.verificationMode
            });

            showMessage(response.data.message);
            setOrgForm({
                name: "",
                slug: "",
                voterLimit: "100",
                verificationMode: "PUBLIC_ELECTION"
            });
            await loadOrganizations();
        } catch (error) {
            showMessage(
                errorText(error, "Failed to create organization"),
                true
            );
        } finally {
            setBusy(false);
        }
    };

    const handleCreateAdmin = async (e) => {
        e.preventDefault();
        setBusy(true);

        try {
            const response = await API.post(
                `/superadmin/organizations/${adminTargetId}/admins`,
                adminForm
            );

            showMessage(response.data.message);
            setAdminForm({ name: "", email: "", password: "" });
            setAdminTargetId(null);
            await loadOrganizations();
        } catch (error) {
            showMessage(
                errorText(error, "Failed to create administrator"),
                true
            );
        } finally {
            setBusy(false);
        }
    };

    const handleToggleStatus = async (organization) => {
        const nextStatus =
            organization.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";

        const confirmed = window.confirm(
            nextStatus === "SUSPENDED"
                ? `Suspend "${organization.name}"? Its administrators and voters will be blocked immediately.`
                : `Activate "${organization.name}"?`
        );

        if (!confirmed) return;

        setBusy(true);

        try {
            const response = await API.put(
                `/superadmin/organizations/${organization.id}/status`,
                { status: nextStatus }
            );

            showMessage(response.data.message);
            await loadOrganizations();
        } catch (error) {
            showMessage(
                errorText(error, "Failed to update organization"),
                true
            );
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <h2>Super Admin Dashboard</h2>

            <p>
                Manage organizations on the platform. Super admins cannot see
                votes or election results.
            </p>

            {message && (
                <p style={{ color: isError ? "crimson" : "green" }}>
                    {message}
                </p>
            )}

            <h3>Create Organization</h3>

            <form onSubmit={handleCreateOrganization}>
                <input
                    type="text"
                    placeholder="Organization name"
                    value={orgForm.name}
                    onChange={(e) =>
                        setOrgForm({ ...orgForm, name: e.target.value })
                    }
                    required
                />{" "}
                <input
                    type="text"
                    placeholder="Slug (optional)"
                    value={orgForm.slug}
                    onChange={(e) =>
                        setOrgForm({ ...orgForm, slug: e.target.value })
                    }
                />{" "}
                <input
                    type="number"
                    min="1"
                    placeholder="Voter limit"
                    value={orgForm.voterLimit}
                    onChange={(e) =>
                        setOrgForm({
                            ...orgForm,
                            voterLimit: e.target.value
                        })
                    }
                />{" "}
                <select
                    value={orgForm.verificationMode}
                    onChange={(e) =>
                        setOrgForm({
                            ...orgForm,
                            verificationMode: e.target.value
                        })
                    }
                >
                    <option value="PUBLIC_ELECTION">
                        Public election (Aadhaar/EPIC)
                    </option>
                    <option value="MEMBER_LIST">
                        Member list (CSV)
                    </option>
                </select>{" "}
                <button type="submit" disabled={busy}>
                    Create
                </button>
            </form>

            <h3>Organizations</h3>

            {organizations.length === 0 ? (
                <p>No organizations yet.</p>
            ) : (
                <table style={{ borderCollapse: "collapse" }}>
                    <thead>
                        <tr>
                            <th style={cellStyle}>Name</th>
                            <th style={cellStyle}>Slug</th>
                            <th style={cellStyle}>Status</th>
                            <th style={cellStyle}>Admins</th>
                            <th style={cellStyle}>Voters</th>
                            <th style={cellStyle}>Voter limit</th>
                            <th style={cellStyle}>Verification</th>
                            <th style={cellStyle}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {organizations.map((organization) => (
                            <tr key={organization.id}>
                                <td style={cellStyle}>{organization.name}</td>
                                <td style={cellStyle}>{organization.slug}</td>
                                <td style={cellStyle}>{organization.status}</td>
                                <td style={cellStyle}>
                                    {organization.admin_count}
                                </td>
                                <td style={cellStyle}>
                                    {organization.voter_count}
                                </td>
                                <td style={cellStyle}>
                                    {organization.voter_limit}
                                </td>
                                <td style={cellStyle}>
                                    {organization.verification_mode ===
                                    "MEMBER_LIST"
                                        ? "Member list"
                                        : "Public election"}
                                </td>
                                <td style={cellStyle}>
                                    <button
                                        disabled={busy}
                                        onClick={() => {
                                            setAdminTargetId(organization.id);
                                            setMessage("");
                                        }}
                                    >
                                        Add admin
                                    </button>{" "}
                                    <button
                                        disabled={busy}
                                        onClick={() =>
                                            handleToggleStatus(organization)
                                        }
                                    >
                                        {organization.status === "ACTIVE"
                                            ? "Suspend"
                                            : "Activate"}
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}

            {adminTargetId && (
                <div style={{ marginTop: "20px" }}>
                    <h3>
                        Add administrator to{" "}
                        {
                            organizations.find(
                                (organization) =>
                                    organization.id === adminTargetId
                            )?.name
                        }
                    </h3>

                    <form onSubmit={handleCreateAdmin}>
                        <input
                            type="text"
                            placeholder="Full name"
                            value={adminForm.name}
                            onChange={(e) =>
                                setAdminForm({
                                    ...adminForm,
                                    name: e.target.value
                                })
                            }
                            required
                        />{" "}
                        <input
                            type="email"
                            placeholder="Email"
                            value={adminForm.email}
                            onChange={(e) =>
                                setAdminForm({
                                    ...adminForm,
                                    email: e.target.value
                                })
                            }
                            required
                        />{" "}
                        <input
                            type="password"
                            placeholder="Password (8+ characters)"
                            value={adminForm.password}
                            onChange={(e) =>
                                setAdminForm({
                                    ...adminForm,
                                    password: e.target.value
                                })
                            }
                            required
                        />{" "}
                        <button type="submit" disabled={busy}>
                            Create administrator
                        </button>{" "}
                        <button
                            type="button"
                            onClick={() => setAdminTargetId(null)}
                        >
                            Cancel
                        </button>
                    </form>
                </div>
            )}
        </div>
    );
}

export default SuperAdminDashboard;
