const DASHBOARD_TAB_ID = '__dashboard__';

class DashboardView {
    constructor(sessionTabManager, authFetch) {
        this.sessionTabManager = sessionTabManager;
        this.authFetch = authFetch;
        this.pollInterval = null;
        this.bgPollInterval = null;
        this.visible = false;
        this.container = null;
        this._createContainer();
        this._startBackgroundPoll();
    }

    _createContainer() {
        this.container = document.createElement('div');
        this.container.className = 'dashboard-container';
        this.container.style.display = 'none';
        this.container.innerHTML = `
            <div class="dashboard-header">
                <h2 class="dashboard-title">Session Dashboard</h2>
            </div>
            <div class="dashboard-grid" id="dashboardGrid"></div>
        `;
        // Insert into main, alongside the terminal container
        const main = document.querySelector('.main');
        if (main) {
            main.appendChild(this.container);
        }
    }

    _startBackgroundPoll() {
        // Poll every 15s in background to keep tab branches/statuses updated
        this._pollTabsOnly();
        this.bgPollInterval = setInterval(() => {
            if (!this.visible) this._pollTabsOnly();
        }, 15000);
    }

    async _pollTabsOnly() {
        try {
            const res = await this.authFetch('/api/dashboard');
            if (!res.ok) return;
            const data = await res.json();
            this._updateTabs(data.sessions);
        } catch (err) {
            // silent
        }
    }

    setEnabled(enabled) {
        const tab = this.sessionTabManager.tabs.get(DASHBOARD_TAB_ID);
        if (enabled) {
            if (tab) tab.style.display = '';
            this._startBackgroundPoll();
        } else {
            // If currently viewing dashboard, switch away
            if (this.visible) {
                this.hide();
                // Switch to first real session tab
                const ids = this.sessionTabManager.getOrderedTabIds().filter(id => id !== DASHBOARD_TAB_ID);
                if (ids.length > 0) this.sessionTabManager.switchToTab(ids[0]);
            }
            if (tab) tab.style.display = 'none';
            // Stop background polling
            if (this.bgPollInterval) {
                clearInterval(this.bgPollInterval);
                this.bgPollInterval = null;
            }
        }
    }

    show() {
        if (this.visible) return;
        this.visible = true;
        this.container.style.display = 'flex';
        // Hide the terminal area
        const termContainer = document.getElementById('terminalContainer');
        if (termContainer) termContainer.style.display = 'none';
        // Hide the overlay too
        const overlay = document.getElementById('overlay');
        if (overlay) overlay.style.display = 'none';
        this._poll();
        this.pollInterval = setInterval(() => this._poll(), 5000);
    }

    hide() {
        if (!this.visible) return;
        this.visible = false;
        this.container.style.display = 'none';
        // Restore the terminal area
        const termContainer = document.getElementById('terminalContainer');
        if (termContainer) termContainer.style.display = '';
        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = null;
        }
    }

    async _poll() {
        try {
            const res = await this.authFetch('/api/dashboard');
            if (!res.ok) return;
            const data = await res.json();
            this._render(data.sessions);
            this._updateTabs(data.sessions);
        } catch (err) {
            console.error('Dashboard poll error:', err);
        }
    }

    _render(sessions) {
        const grid = this.container.querySelector('#dashboardGrid');

        if (!sessions || sessions.length === 0) {
            grid.innerHTML = `
                <div class="dashboard-empty">
                    <p>No sessions yet.</p>
                    <p class="dashboard-empty-hint">Create a session using the + button in the tab bar.</p>
                </div>
            `;
            return;
        }

        grid.innerHTML = sessions.map(s => `
            <div class="dashboard-card" data-session-id="${s.id}" data-status="${s.status}">
                <div class="dashboard-card-header">
                    <span class="dashboard-folder">${this._escapeHtml(s.folder)}</span>
                    <span class="dashboard-status dashboard-status--${s.status}">
                        <span class="dashboard-status-dot"></span>
                        ${s.status}
                    </span>
                </div>
                <div class="dashboard-card-body">
                    ${s.branch ? `<div class="dashboard-branch">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <line x1="6" y1="3" x2="6" y2="15"/>
                            <circle cx="18" cy="6" r="3"/>
                            <circle cx="6" cy="18" r="3"/>
                            <path d="M18 9a9 9 0 0 1-9 9"/>
                        </svg>
                        ${this._escapeHtml(s.branch)}
                    </div>` : ''}
                    <div class="dashboard-badges">
                        ${s.gitChanges > 0 ? `<span class="dashboard-badge dashboard-badge--changes">${s.gitChanges} change${s.gitChanges !== 1 ? 's' : ''}</span>` : ''}
                        ${s.unpushedCommits > 0 ? `<span class="dashboard-badge dashboard-badge--unpushed">${s.unpushedCommits} unpushed</span>` : ''}
                    </div>
                </div>
                ${s.tail ? `<div class="dashboard-card-tail"><pre>${this._escapeHtml(s.tail)}</pre></div>` : ''}
                <div class="dashboard-card-footer">
                    <span class="dashboard-session-name">${this._escapeHtml(s.name)}</span>
                    <button class="dashboard-vscode-btn" data-dir="${this._escapeHtml(s.workingDir || '')}" title="Open in VS Code">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="16 18 22 12 16 6"/>
                            <polyline points="8 6 2 12 8 18"/>
                        </svg>
                    </button>
                </div>
            </div>
        `).join('');

        grid.querySelectorAll('.dashboard-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.dashboard-vscode-btn')) return;
                const sessionId = card.dataset.sessionId;
                this.sessionTabManager.switchToTab(sessionId);
            });
        });

        grid.querySelectorAll('.dashboard-vscode-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._openInVSCode(btn.dataset.dir);
            });
        });
    }

    _updateTabs(sessions) {
        if (!sessions) return;
        for (const s of sessions) {
            const tab = this.sessionTabManager.tabs.get(s.id);
            if (!tab) continue;
            const branchEl = tab.querySelector('.tab-branch');
            if (branchEl) {
                branchEl.textContent = s.branch || '';
            }
        }
    }

    async _openInVSCode(workingDir) {
        if (!workingDir) return;
        try {
            const res = await this.authFetch('/api/open-editor', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ workingDir })
            });
            if (!res.ok) {
                const data = await res.json();
                console.error('Failed to open VS Code:', data.error || data.message);
            }
        } catch (err) {
            console.error('Failed to open VS Code:', err);
        }
    }

    _escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str || '';
        return div.innerHTML;
    }
}
