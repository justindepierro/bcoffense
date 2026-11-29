/* workspace-tab-coordinator.js - inactive single-tab admission foundation */
(function () {
  if (window.workspaceTabCoordinator) {
    if (window.workspaceTabCoordinator.protocolVersion !== 10 ||
        typeof window.workspaceTabCoordinator.startWorkspaceTabLease !== "function" ||
        typeof window.workspaceTabCoordinator.revalidateWorkspaceTabLease !== "function" ||
        typeof window.workspaceTabCoordinator.withWorkspaceWriter !== "function" ||
        typeof window.workspaceTabCoordinator.trackWorkspaceWriter !== "function" ||
        typeof window.workspaceTabCoordinator.assertWorkspaceMutationReady !== "function" ||
        typeof window.workspaceTabCoordinator.hasBlockedWorkspaceWrites !== "function" ||
        typeof window.workspaceTabCoordinator.assertNoBlockedWorkspaceWrites !== "function" ||
        typeof window.workspaceTabCoordinator.withSingleWorkspaceTab !== "function" ||
        typeof window.workspaceTabCoordinator.bindLifecycleListeners !== "function") {
      throw new Error("The app tab coordinator version is incompatible. Reload before continuing.");
    }
    window.workspaceTabCoordinator.bindLifecycleListeners();
    return;
  }

  const WORKSPACE_TAB_ADMISSION_LOCK = window.workspaceScope?.key("bcoffense-workspace-tab-admission-v1") || "bcoffense-workspace-tab-admission-v1";
  const WORKSPACE_TAB_LIFETIME_LOCK = window.workspaceScope?.key("bcoffense-workspace-tab-lifetime-v1") || "bcoffense-workspace-tab-lifetime-v1";
  let workspaceTabLease = null;
  let workspaceTabLeaseStart = null;
  let workspaceTabExclusiveRunning = false;
  let workspaceTabLeaseLost = false;
  let workspaceTabCoordinationStarted = false;
  let workspaceTabWriters = 0;
  let workspaceTabWriteConflict = false;
  let workspaceTabResumeRevalidationPending = false;
  let workspaceTabResumeRevalidationRunning = false;
  let workspaceTabWasHidden = typeof document !== "undefined" && document.visibilityState === "hidden";

  function _wsTabLockError(message, code) {
    const error = new Error(message);
    error.code = code;
    if (code === "BC_TAB_LOCK_BUSY" || code === "BC_TAB_WRITES_PENDING") error.retryable = true;
    return error;
  }

  function _wsRequireTabLocks() {
    if (typeof navigator === "undefined" || !navigator.locks || typeof navigator.locks.request !== "function") {
      throw _wsTabLockError(
        "This browser cannot coordinate open app tabs. Keep this device's data and use a supported browser.",
        "BC_TAB_LOCK_UNAVAILABLE",
      );
    }
  }

  function _wsAssertTabLeaseNotLost() {
    if (workspaceTabLeaseLost) {
      throw _wsTabLockError("This tab lost its coordination lock. Keep this device's data and reload before continuing.", "BC_TAB_LOCK_LOST");
    }
  }

  function _wsNotifyTabWriteReady() {
    // Let rejected writer promises register their deferred work before notifying.
    setTimeout(() => {
      if (!workspaceTabLeaseLost && workspaceTabLease && !workspaceTabLeaseStart &&
          !workspaceTabExclusiveRunning && !workspaceTabWriters &&
          !workspaceTabResumeRevalidationPending && !workspaceTabResumeRevalidationRunning) {
        document.dispatchEvent(new CustomEvent("workspace-tab-write-ready"));
      }
    }, 0);
  }

  function _wsTryResumeLeaseRevalidation() {
    if (!workspaceTabResumeRevalidationPending || workspaceTabResumeRevalidationRunning ||
        !workspaceTabCoordinationStarted || !workspaceTabLease || workspaceTabLeaseStart ||
        workspaceTabExclusiveRunning || workspaceTabWriters) return;
    workspaceTabResumeRevalidationPending = false;
    workspaceTabResumeRevalidationRunning = true;
    revalidateWorkspaceTabLease()
      .catch((error) => {
        console.error("Could not revalidate the app tab lock after page resume:", error);
        _wsMarkTabLeaseLost(error);
      })
      .finally(() => {
        workspaceTabResumeRevalidationRunning = false;
        _wsNotifyTabWriteReady();
        _wsTryResumeLeaseRevalidation();
      });
  }

  function _wsRequestResumeLeaseRevalidation() {
    if (!workspaceTabCoordinationStarted || (!workspaceTabLease && !workspaceTabExclusiveRunning)) return;
    if (workspaceTabResumeRevalidationRunning) return;
    workspaceTabResumeRevalidationPending = true;
    if (workspaceTabWriters || workspaceTabExclusiveRunning) workspaceTabWriteConflict = true;
    _wsTryResumeLeaseRevalidation();
  }

  function _wsHandleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      workspaceTabWasHidden = true;
    } else if (workspaceTabWasHidden) {
      workspaceTabWasHidden = false;
      _wsRequestResumeLeaseRevalidation();
    }
  }

  function _wsHandlePageShow(event) {
    if (event.persisted) _wsRequestResumeLeaseRevalidation();
  }

  function _wsBindLifecycleListeners() {
    document.addEventListener("workspace-tab-write-ready", _wsTryResumeLeaseRevalidation);
    document.addEventListener("visibilitychange", _wsHandleVisibilityChange);
    window.addEventListener("pageshow", _wsHandlePageShow);
  }

  function _wsMarkTabLeaseLost(reason) {
    if (workspaceTabLeaseLost) return;
    workspaceTabLeaseLost = true;
    workspaceTabWriteConflict = true;
    workspaceTabLease = null;
    console.error("The app tab lock was unexpectedly lost:", reason);
    document.dispatchEvent(new CustomEvent("workspace-tab-lease-lost"));
  }

  async function _wsRunObservedTabLock(name, options, callback) {
    let callbackPromise = null;
    let callbackRejected = false;
    let callbackError;
    let requestRevoked = false;
    const request = navigator.locks.request(name, options, (lock) => {
      if (!lock) return callback(lock);
      if (requestRevoked) {
        _wsAssertTabLeaseNotLost();
      }
      callbackPromise = Promise.resolve().then(() => callback(lock));
      callbackPromise.then(undefined, (error) => {
        callbackRejected = true;
        callbackError = error;
      });
      return callbackPromise;
    });
    try {
      return await request;
    } catch (error) {
      if (error?.name === "AbortError" &&
          !(callbackRejected && callbackError === error)) {
        requestRevoked = true;
        _wsMarkTabLeaseLost(error);
        if (callbackPromise) {
          try {
            await callbackPromise;
          } catch (callbackFailure) {
            console.error("Work continued after the app tab lock was lost and failed:", callbackFailure);
          }
        }
        _wsAssertTabLeaseNotLost();
      }
      throw error;
    }
  }

  async function _wsAcquireTabLease() {
    let markHeld;
    const held = new Promise((resolve) => { markHeld = resolve; });
    const lease = { release: null, request: null, acquired: false, releasing: false };
    lease.request = navigator.locks.request(WORKSPACE_TAB_LIFETIME_LOCK, { mode: "shared" }, async () => {
      await new Promise((resolve) => {
        lease.release = resolve;
        lease.acquired = true;
        markHeld();
      });
    });
    const reportLost = (reason) => {
      if (lease.acquired) _wsMarkTabLeaseLost(reason);
    };
    lease.request.then(
      () => {
        if (!lease.releasing) reportLost(new Error("The shared tab lock ended unexpectedly."));
      },
      reportLost,
    );
    await Promise.race([
      held,
      lease.request.then(() => {
        throw _wsTabLockError("The app tab lock ended before it was acquired.", "BC_TAB_LOCK_UNAVAILABLE");
      }),
    ]);
    if (workspaceTabLeaseLost) {
      lease.releasing = true;
      lease.release();
      try {
        await lease.request;
      } catch (error) {
        console.warn("The app tab lock was lost before startup completed:", error);
      }
    }
    _wsAssertTabLeaseNotLost();
    workspaceTabLease = lease;
  }

  // Admission is not wired into startup or recovery yet.
  async function startWorkspaceTabLease() {
    _wsRequireTabLocks();
    _wsAssertTabLeaseNotLost();
    if (workspaceTabExclusiveRunning) {
      throw _wsTabLockError("This tab is already performing a protected operation.", "BC_TAB_LOCK_BUSY");
    }
    if (workspaceTabWriters) {
      throw _wsTabLockError("Workspace writes are still in progress. Keep this device open and try again when they finish.", "BC_TAB_WRITES_PENDING");
    }
    workspaceTabCoordinationStarted = true;
    if (!workspaceTabLeaseStart) {
      if (workspaceTabLease) return revalidateWorkspaceTabLease();
      workspaceTabLeaseStart = _wsRunObservedTabLock(
        WORKSPACE_TAB_ADMISSION_LOCK,
        { mode: "shared" },
        _wsAcquireTabLease,
      );
    }
    const pending = workspaceTabLeaseStart;
    try {
      await pending;
      document.dispatchEvent(new CustomEvent("workspace-tab-lease-revalidated"));
    } finally {
      if (workspaceTabLeaseStart === pending) workspaceTabLeaseStart = null;
      _wsNotifyTabWriteReady();
    }
  }

  async function revalidateWorkspaceTabLease() {
    _wsRequireTabLocks();
    _wsAssertTabLeaseNotLost();
    if (!workspaceTabLease || workspaceTabLeaseStart || workspaceTabExclusiveRunning || workspaceTabWriters) {
      throw _wsTabLockError("This tab is not ready to revalidate its lock.", "BC_TAB_LOCK_BUSY");
    }
    // Releasing and awaiting the old request exposes revocation deferred while
    // the page was frozen; admission stays held until the replacement is held.
    const lease = workspaceTabLease;
    const pending = _wsRunObservedTabLock(
      WORKSPACE_TAB_ADMISSION_LOCK,
      { mode: "shared" },
      async () => {
        _wsAssertTabLeaseNotLost();
        workspaceTabLease = null;
        lease.releasing = true;
        lease.release();
        await lease.request;
        _wsAssertTabLeaseNotLost();
        await _wsAcquireTabLease();
      },
    ).catch((error) => {
      _wsMarkTabLeaseLost(error);
      _wsAssertTabLeaseNotLost();
    });
    workspaceTabLeaseStart = pending;
    try {
      await pending;
      document.dispatchEvent(new CustomEvent("workspace-tab-lease-revalidated"));
    } finally {
      if (workspaceTabLeaseStart === pending) workspaceTabLeaseStart = null;
      _wsNotifyTabWriteReady();
    }
  }

  function _wsAssertWorkspaceWriterReady() {
    _wsAssertTabLeaseNotLost();
    if (workspaceTabResumeRevalidationPending || workspaceTabResumeRevalidationRunning) {
      throw _wsTabLockError("Workspace writes are paused while this tab revalidates after resuming. Keep this device open and retry.", "BC_TAB_LOCK_BUSY");
    }
    if (workspaceTabCoordinationStarted &&
        (!workspaceTabLease || workspaceTabLeaseStart || workspaceTabExclusiveRunning)) {
      throw _wsTabLockError("This tab is not ready to start a workspace write. Keep the current work and try again.", "BC_TAB_LOCK_BUSY");
    }
  }

  function _wsAssertWorkspaceMutationReady() {
    if (workspaceTabExclusiveRunning) workspaceTabWriteConflict = true;
    try {
      _wsAssertWorkspaceWriterReady();
    } catch (error) {
      if (workspaceTabLeaseLost ||
          (workspaceTabCoordinationStarted &&
           workspaceTabLeaseStart &&
           error?.code === "BC_TAB_LOCK_BUSY") ||
          ((workspaceTabResumeRevalidationPending || workspaceTabResumeRevalidationRunning) &&
           error?.code === "BC_TAB_LOCK_BUSY")) {
        workspaceTabWriteConflict = true;
      }
      throw error;
    }
  }

  function _wsAssertNoBlockedWorkspaceWrites() {
    if (workspaceTabWriteConflict) {
      throw _wsTabLockError("A save was blocked during a protected operation. The operation may have started; keep this tab and review its work.", "BC_TAB_WRITE_CONFLICT");
    }
  }

  async function trackWorkspaceWriter(operation) {
    if (typeof operation !== "function") throw new TypeError("A workspace write operation is required.");
    _wsAssertWorkspaceWriterReady();
    workspaceTabWriters += 1;
    try {
      const result = await operation(_wsAssertWorkspaceWriterReady);
      _wsAssertWorkspaceWriterReady();
      return result;
    } catch (error) {
      if (workspaceTabLeaseLost && error?.code !== "BC_TAB_LOCK_LOST") {
        console.error("A workspace write failed after the app tab lock was lost:", error);
        _wsAssertTabLeaseNotLost();
      }
      throw error;
    } finally {
      workspaceTabWriters -= 1;
      if (!workspaceTabWriters) {
        _wsTryResumeLeaseRevalidation();
        _wsNotifyTabWriteReady();
      }
    }
  }

  function withWorkspaceWriter(operation) {
    _wsRequireTabLocks();
    _wsAssertWorkspaceWriterReady();
    if (!workspaceTabLease || workspaceTabLeaseStart || workspaceTabExclusiveRunning) {
      throw _wsTabLockError("This tab is not ready to start a workspace write. Keep the current work and try again.", "BC_TAB_LOCK_BUSY");
    }
    return trackWorkspaceWriter(operation);
  }

  async function withSingleWorkspaceTab(operation) {
    _wsRequireTabLocks();
    if (typeof operation !== "function") throw new TypeError("A protected operation is required.");
    _wsAssertTabLeaseNotLost();
    _wsAssertNoBlockedWorkspaceWrites();
    if (!workspaceTabLease || workspaceTabLeaseStart || workspaceTabExclusiveRunning) {
      throw _wsTabLockError("This tab is not ready for a protected operation.", "BC_TAB_LOCK_BUSY");
    }
    if (workspaceTabWriters) {
      throw _wsTabLockError("Workspace writes are still in progress. Keep this device open and try again when they finish.", "BC_TAB_WRITES_PENDING");
    }
    if (workspaceTabResumeRevalidationPending || workspaceTabResumeRevalidationRunning) {
      throw _wsTabLockError("This tab is revalidating after resuming. Try again when it is ready.", "BC_TAB_LOCK_BUSY");
    }
    workspaceTabExclusiveRunning = true;
    try {
      return await _wsRunObservedTabLock(WORKSPACE_TAB_ADMISSION_LOCK, { ifAvailable: true }, async (admission) => {
        if (!admission) {
          throw _wsTabLockError("Another app tab is starting or performing a protected operation. Try again.", "BC_TAB_LOCK_BUSY");
        }
        _wsAssertTabLeaseNotLost();
        const lease = workspaceTabLease;
        workspaceTabLease = null;
        lease.releasing = true;
        lease.release();
        await lease.request;
        try {
          return await _wsRunObservedTabLock(WORKSPACE_TAB_LIFETIME_LOCK, { ifAvailable: true }, async (lock) => {
            if (!lock) {
              throw _wsTabLockError("Close other app tabs and try again.", "BC_TAB_LOCK_BUSY");
            }
            let active = true;
            const assertProtected = () => {
              _wsAssertTabLeaseNotLost();
              _wsAssertNoBlockedWorkspaceWrites();
              if (!active || !workspaceTabExclusiveRunning || workspaceTabWriters) {
                throw _wsTabLockError("The protected app tab operation is no longer active. Keep this device's data and retry safely.", "BC_TAB_LOCK_BUSY");
              }
            };
            try {
              assertProtected();
              const result = await operation(assertProtected);
              assertProtected();
              return result;
            } finally {
              active = false;
            }
          });
        } finally {
          if (!workspaceTabLeaseLost) {
            try {
              await _wsAcquireTabLease();
            } catch (error) {
              console.error("Could not reacquire the app tab lock:", error);
              _wsMarkTabLeaseLost(error);
              throw _wsTabLockError("The app tab lock could not be reacquired. An operation may have started; keep this device's data and reload before continuing.", "BC_TAB_LOCK_UNAVAILABLE");
            }
          }
        }
      });
    } finally {
      workspaceTabExclusiveRunning = false;
      _wsTryResumeLeaseRevalidation();
      _wsNotifyTabWriteReady();
    }
  }

  // A startup gate and the app shell must share one coordinator across document.open().
  window.workspaceTabCoordinator = {
    protocolVersion: 10,
    startWorkspaceTabLease,
    revalidateWorkspaceTabLease,
    withWorkspaceWriter,
    trackWorkspaceWriter,
    assertWorkspaceMutationReady: _wsAssertWorkspaceMutationReady,
    hasBlockedWorkspaceWrites: () => workspaceTabWriteConflict,
    assertNoBlockedWorkspaceWrites: _wsAssertNoBlockedWorkspaceWrites,
    withSingleWorkspaceTab,
    bindLifecycleListeners: _wsBindLifecycleListeners,
  };
  _wsBindLifecycleListeners();
})();
