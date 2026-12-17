import { useCallback, useEffect, useState } from "react";
import API from "../api";

// The server accepts request bodies up to about 100 KB.
const MAX_FILE_CHARACTERS = 90000;

function MemberManagement() {
    const [members, setMembers] = useState([]);
    const [summary, setSummary] = useState({
        total: 0,
        active: 0,
        removed: 0,
        registered: 0
    });
    const [pagination, setPagination] = useState({
        page: 1,
        totalPages: 1,
        total: 0
    });

    const [search, setSearch] = useState("");
    const [appliedSearch, setAppliedSearch] = useState("");
    const [page, setPage] = useState(1);

    const [message, setMessage] = useState("");
    const [isError, setIsError] = useState(false);
    const [importErrors, setImportErrors] = useState([]);
    const [busy, setBusy] = useState(false);
    const [fileInputKey, setFileInputKey] = useState(0);

    const showMessage = (text, error = false) => {
        setMessage(text);
        setIsError(error);
    };

    const loadMembers = useCallback(async () => {
        try {
            const response = await API.get("/members", {
                params: { page, limit: 25, search: appliedSearch }
            });

            setMembers(response.data.members || []);
            setSummary(response.data.summary);
            setPagination(response.data.pagination);
        } catch (error) {
            showMessage(
                error.response?.data?.message || "Failed to load members",
                true
            );
        }
    }, [page, appliedSearch]);

    useEffect(() => {
        loadMembers();
    }, [loadMembers]);

    const handleFileChosen = async (event) => {
        const file = event.target.files?.[0];

        if (!file) return;

        setImportErrors([]);

        try {
            const text = await file.text();

            if (text.length > MAX_FILE_CHARACTERS) {
                showMessage(
                    "This file is too large. Split it into smaller files of about 1,500 members each.",
                    true
                );
                setFileInputKey((key) => key + 1);
                return;
            }

            setBusy(true);

            const response = await API.post("/members/import", { csv: text });

            showMessage(response.data.message);
            setPage(1);
            await loadMembers();
        } catch (error) {
            showMessage(
                error.response?.data?.message || "Import failed",
                true
            );
            setImportErrors(error.response?.data?.errors || []);
        } finally {
            setBusy(false);
            setFileInputKey((key) => key + 1);
        }
    };

    const changeStatus = async (member, action) => {
        if (action === "remove") {
            const confirmed = window.confirm(
                `Remove ${member.name}? ${
                    member.registered
                        ? "They will lose access to this organization's elections immediately."
                        : "They will no longer be able to register."
                }`
            );

            if (!confirmed) return;
        }

        setBusy(true);

        try {
            const response = await API.put(`/members/${member.id}/${action}`);
            showMessage(response.data.message);
            await loadMembers();
        } catch (error) {
            showMessage(
                error.response?.data?.message || "Could not update member",
                true
            );
        } finally {
            setBusy(false);
        }
    };

    const applySearch = (event) => {
        event.preventDefault();
        setPage(1);
        setAppliedSearch(search.trim());
    };

    return (
        <section className="section">
            <div className="section-heading">
                <div>
                    <span className="section-label">MEMBER LIST</span>
                    <h2>Eligible Members</h2>
                    <p>
                        Only people on this list can register. A person whose
                        email and member ID match is approved automatically.
                    </p>
                </div>

                <button type="button" onClick={loadMembers}>
                    Refresh
                </button>
            </div>

            {message && (
                <div
                    className={`system-message ${
                        isError ? "error-message" : "success-message"
                    }`}
                    role="alert"
                >
                    {message}
                </div>
            )}

            {importErrors.length > 0 && (
                <div className="system-message error-message">
                    <strong>Fix these rows and upload again:</strong>
                    <ul>
                        {importErrors.map((item, index) => (
                            <li key={index}>
                                Line {item.line}: {item.problem}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <div className="admin-stats-grid">
                <div className="admin-stat-card">
                    <div className="admin-stat-icon">📋</div>
                    <div>
                        <span>On the list</span>
                        <strong>{summary.active}</strong>
                    </div>
                </div>

                <div className="admin-stat-card">
                    <div className="admin-stat-icon">✅</div>
                    <div>
                        <span>Registered</span>
                        <strong>{summary.registered}</strong>
                    </div>
                </div>

                <div className="admin-stat-card">
                    <div className="admin-stat-icon">🚫</div>
                    <div>
                        <span>Removed</span>
                        <strong>{summary.removed}</strong>
                    </div>
                </div>
            </div>

            <div className="admin-form-card">
                <h3>Import members (CSV)</h3>

                <p>
                    The first row must be a header:{" "}
                    <code>name,email,member_id</code>. Example row:{" "}
                    <code>Asha Rao,asha@example.com,EMP-1001</code>. If any
                    row has a problem, nothing is imported.
                </p>

                <input
                    key={fileInputKey}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleFileChosen}
                    disabled={busy}
                />
            </div>

            <form
                onSubmit={applySearch}
                style={{ margin: "16px 0", display: "flex", gap: "8px" }}
            >
                <input
                    type="text"
                    placeholder="Search by name, email or member ID"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    style={{ flex: 1 }}
                />
                <button type="submit">Search</button>
            </form>

            {members.length === 0 ? (
                <div className="empty-state">
                    <div className="empty-icon">📋</div>
                    <h3>No members found</h3>
                    <p>Upload a CSV file to add eligible members.</p>
                </div>
            ) : (
                <div className="admin-list">
                    {members.map((member) => (
                        <div className="admin-list-card" key={member.id}>
                            <div className="admin-avatar">
                                {member.name?.charAt(0)?.toUpperCase()}
                            </div>

                            <div className="admin-list-info">
                                <h3>{member.name}</h3>
                                <p>
                                    {member.email} · ID {member.memberCode}
                                </p>

                                <span
                                    className={`status-badge ${
                                        member.status === "ACTIVE"
                                            ? "success"
                                            : "neutral"
                                    }`}
                                >
                                    {member.status}
                                </span>{" "}
                                <span
                                    className={`status-badge ${
                                        member.registered
                                            ? "verified"
                                            : "pending"
                                    }`}
                                >
                                    {member.registered
                                        ? "Registered"
                                        : "Not registered yet"}
                                </span>
                            </div>

                            {member.status === "ACTIVE" ? (
                                <button
                                    type="button"
                                    className="danger-button"
                                    disabled={busy}
                                    onClick={() =>
                                        changeStatus(member, "remove")
                                    }
                                >
                                    Remove
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                        changeStatus(member, "restore")
                                    }
                                >
                                    Restore
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {pagination.totalPages > 1 && (
                <div style={{ marginTop: "16px" }}>
                    <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage(page - 1)}
                    >
                        Previous
                    </button>{" "}
                    Page {pagination.page} of {pagination.totalPages}{" "}
                    <button
                        type="button"
                        disabled={page >= pagination.totalPages}
                        onClick={() => setPage(page + 1)}
                    >
                        Next
                    </button>
                </div>
            )}
        </section>
    );
}

export default MemberManagement;
