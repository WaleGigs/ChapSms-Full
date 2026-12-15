"use client";



import { useCallback, useEffect, useRef, useState } from "react";

import {

  ArrowUpDown,

  Check,

  ChevronDown,

  LoaderCircle,

  MoreVertical,

  RefreshCw,

  Search,

  ShieldCheck,

  UserCheck,

  UserX,

  WalletCards,

  Trash2,

} from "lucide-react";

import toast from "react-hot-toast";



import { api } from "@/lib/api";

const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "balance", label: "Balance, high to low" },
  { value: "deposit", label: "Total deposit, high to low" },
  { value: "email", label: "Email A–Z" },
  { value: "name", label: "Name A–Z" },
];

function SortMenu({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const current = SORT_OPTIONS.find((option) => option.value === value) || SORT_OPTIONS[0];

  useEffect(() => {
    if (!open) return undefined;
    function handlePointer(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    function handleKey(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-full sm:w-auto">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((isOpen) => !isOpen)}
        className={`inline-flex h-11 w-full items-center gap-2.5 rounded-xl bg-slate-50 px-3.5 text-sm transition hover:bg-slate-100 sm:w-auto sm:min-w-60 ${
          open ? "ring-2 ring-blue-500/40" : ""
        }`}
      >
        <ArrowUpDown size={16} className="shrink-0 text-blue-600" />
        <span className="text-slate-500">Sort:</span>
        <span className="truncate font-semibold text-slate-950">{current.label}</span>
        <ChevronDown
          size={16}
          className={`ml-auto shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute right-0 z-30 mt-2 w-full min-w-60 rounded-2xl bg-white p-1.5 shadow-2xl shadow-black/20 ring-1 ring-border"
        >
          {SORT_OPTIONS.map((option) => {
            const selected = option.value === current.value;
            return (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => { onChange(option.value); setOpen(false); }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-slate-100 ${
                    selected ? "font-semibold text-blue-600" : "font-medium text-slate-700"
                  }`}
                >
                  {option.label}
                  {selected && <Check size={16} className="shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}



export default function AdminUsersPage() {

  const [users, setUsers] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const requestId = useRef(0);

  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("newest");

  const [loading, setLoading] = useState(true);

  const [actionLoading, setActionLoading] = useState("");

  const [openMenuId, setOpenMenuId] = useState(null);



  const loadUsers = useCallback(async (searchValue = "", requestedPage = 1, sortValue = "newest") => {
    const currentRequest = ++requestId.current;
    try {
      setLoading(true);
      const params = new URLSearchParams({ page: String(requestedPage), limit: "25", sort: sortValue });
      if (searchValue.trim()) params.set("search", searchValue.trim());
      const response = await api(`/admin/users?${params.toString()}`);
      if (currentRequest !== requestId.current) return;
      setUsers(response.users || []);
      setPagination(response.pagination || { total: (response.users || []).length, totalPages: 1 });
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      toast.error(error.message || "Unable to load users");
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => loadUsers(search, page, sort), 350);
    return () => { clearTimeout(timeout); requestId.current += 1; };
  }, [search, page, sort, loadUsers]);

  async function toggleStatus(user) {

    try {

      setActionLoading(user._id);

      setOpenMenuId(null);



      const response = await api(

        `/admin/users/${user._id}/status`,

        {

          method: "PATCH",

          body: JSON.stringify({

            suspended: !user.suspended,

          }),

        }

      );



      setUsers((currentUsers) =>

        currentUsers.map((currentUser) =>

          currentUser._id === user._id

            ? {

                ...currentUser,

                ...response.user,

              }

            : currentUser

        )

      );



      toast.success(

        user.suspended

          ? "User activated successfully"

          : "User suspended successfully"

      );

    } catch (error) {

      toast.error(error.message || "Unable to update user status");

    } finally {

      setActionLoading("");

    }

  }



  async function toggleRole(user) {

    const nextRole = user.role === "admin" ? "user" : "admin";



    const confirmed = window.confirm(

      nextRole === "admin"

        ? `Promote ${user.firstName} to administrator?`

        : `Remove administrator access from ${user.firstName}?`

    );



    if (!confirmed) return;



    try {

      setActionLoading(user._id);

      setOpenMenuId(null);



      const response = await api(

        `/admin/users/${user._id}/role`,

        {

          method: "PATCH",

          body: JSON.stringify({

            role: nextRole,

          }),

        }

      );



      setUsers((currentUsers) =>

        currentUsers.map((currentUser) =>

          currentUser._id === user._id

            ? {

                ...currentUser,

                ...response.user,

              }

            : currentUser

        )

      );



      toast.success(

        nextRole === "admin"

          ? "User promoted to admin"

          : "Admin role removed"

      );

    } catch (error) {

      toast.error(error.message || "Unable to update user role");

    } finally {

      setActionLoading("");

    }

  }



  async function adjustWallet(user, adjustmentType) {

    const enteredAmount = window.prompt(

      adjustmentType === "credit"

        ? `Enter the amount to credit ${user.firstName}'s wallet:`

        : `Enter the amount to debit from ${user.firstName}'s wallet:`

    );



    if (enteredAmount === null) return;



    const numericAmount = Number(enteredAmount);



    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {

      toast.error("Enter a valid amount greater than zero");

      return;

    }



    const amount =

      adjustmentType === "credit"

        ? numericAmount

        : -numericAmount;



    try {

      setActionLoading(user._id);

      setOpenMenuId(null);



      const response = await api(

        `/admin/users/${user._id}/wallet`,

        {

          method: "PATCH",

          body: JSON.stringify({

            amount,

          }),

        }

      );



      const nextBalance = Number(

        response.balance || 0

      );



      setUsers((currentUsers) =>

        currentUsers.map((currentUser) =>

          currentUser._id === user._id

            ? {

                ...currentUser,

                wallet: nextBalance,

                walletBalance: nextBalance,

                currentBalance: nextBalance,

              }

            : currentUser

        )

      );



      toast.success(

        adjustmentType === "credit"

          ? `Wallet credited. New balance: ₦${nextBalance.toLocaleString(

              "en-NG"

            )}`

          : `Wallet debited. New balance: ₦${nextBalance.toLocaleString(

              "en-NG"

            )}`

      );

    } catch (error) {

      toast.error(error.message || "Unable to update wallet");

    } finally {

      setActionLoading("");

    }

  }



  async function deleteUser(user) {

    const confirmed = window.confirm(

      `Delete ${user.firstName} ${user.lastName}? This will also delete their wallet, orders, and payments.`

    );



    if (!confirmed) return;



    try {

      setActionLoading(user._id);

      setOpenMenuId(null);



      await api(`/admin/users/${user._id}`, {

        method: "DELETE",

      });



      setUsers((currentUsers) =>

        currentUsers.filter(

          (currentUser) => currentUser._id !== user._id

        )

      );



      toast.success("User deleted successfully");

    } catch (error) {

      toast.error(error.message || "Unable to delete user");

    } finally {

      setActionLoading("");

    }

  }



  function formatDate(value) {

    if (!value) return "—";



    return new Intl.DateTimeFormat("en-NG", {

      day: "numeric",

      month: "short",

      year: "numeric",

    }).format(new Date(value));

  }



  function formatNaira(value) {

    const amount = Number(value || 0);



    return `₦${(

      Number.isFinite(amount) ? amount : 0

    ).toLocaleString("en-NG", {

      maximumFractionDigits: 2,

    })}`;

  }



  function sourceInfo(value) {
    const source = String(value || "").trim().toLowerCase();
    if (source === "snapchat") return { label: "Snapchat Ads", className: "bg-yellow-50 text-yellow-800" };
    if (source === "tiktok") return { label: "TikTok Ads", className: "bg-slate-900 text-white" };
    if (source === "instagram") return { label: "Instagram", className: "bg-pink-50 text-pink-700" };
    if (source === "facebook") return { label: "Facebook", className: "bg-indigo-50 text-indigo-700" };
    if (source === "organic") return { label: "Organic", className: "bg-emerald-50 text-emerald-700" };
    if (source === "direct") return { label: "Direct", className: "bg-blue-50 text-blue-700" };
    if (source === "other") return { label: "Other", className: "bg-slate-100 text-slate-600" };
    return { label: "Unknown", className: "bg-slate-100 text-slate-500" };
  }

  return (

    <div className="mx-auto w-full max-w-6xl">

      <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">

        <div>

          <h1 className="text-3xl font-black tracking-tight text-slate-950">

            Users

          </h1>



          <p className="mt-2 text-sm text-slate-500">

            Manage registered ChapsSmS accounts.

          </p>

        </div>



        <button

          type="button"

          onClick={() => loadUsers(search, page, sort)}

          disabled={loading}

          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"

        >

          <RefreshCw

            size={16}

            className={loading ? "animate-spin" : ""}

          />

          Refresh

        </button>

      </div>



      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">

        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center">

          <div className="relative w-full max-w-md">

            <Search

              size={18}

              className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"

            />



            <input

              type="search"

              value={search}

              onChange={(event) => { setSearch(event.target.value); setPage(1); }}

              placeholder="Search name or email..."

              className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 pl-11 pr-4 text-sm text-slate-950 outline-none transition focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-100"

            />

          </div>

          <div className="sm:ml-auto">
            <SortMenu value={sort} onChange={(value) => { setSort(value); setPage(1); }} />
          </div>

        </div>



        {loading ? (

          <div className="flex min-h-72 items-center justify-center">

            <div className="text-center">

              <LoaderCircle

                className="mx-auto animate-spin text-blue-600"

                size={28}

              />



              <p className="mt-3 text-sm text-slate-500">

                Loading users...

              </p>

            </div>

          </div>

        ) : users.length === 0 ? (

          <div className="px-6 py-16 text-center">

            <p className="font-bold text-slate-700">

              No users found

            </p>



            <p className="mt-1 text-sm text-slate-500">

              Try another search term.

            </p>

          </div>

        ) : (

          <>

            {/* Desktop table */}

            <div className="hidden overflow-x-auto md:block">

              <table className="w-full">

                <thead>

                  <tr className="border-b border-slate-200 bg-slate-50 text-left">

                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      User

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">Registration source</th>

                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Role

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Status

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Balance

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Total deposited

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Total bonus

                    </th>



                    <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-slate-400">

                      Joined

                    </th>



                    <th className="w-16 px-6 py-4" />

                  </tr>

                </thead>



                <tbody className="divide-y divide-border">

                  {users.map((user) => {

                    const isWorking =

                      actionLoading === user._id;



                    return (

                      <tr

                        key={user._id}

                        className="transition hover:bg-slate-50/70"

                      >

                        <td className="px-6 py-4">

                          <div className="flex items-center gap-3">

                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-sm font-black text-blue-700">

                              {user.firstName?.[0] || "U"}

                              {user.lastName?.[0] || ""}

                            </div>



                            <div className="min-w-0">

                              <p className="truncate font-bold text-slate-950">

                                {user.firstName} {user.lastName}

                              </p>



                              <p className="truncate text-sm text-slate-500">

                                {user.email}

                              </p>

                            </div>

                          </div>

                        </td>
                        <td className="px-6 py-4">
                          <span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold ${sourceInfo(user.registrationSource).className}`}>
                            {sourceInfo(user.registrationSource).label}
                          </span>
                        </td>




                        <td className="px-6 py-4">

                          <span

                            className={`inline-flex rounded-full px-3 py-1.5 text-xs font-bold ${

                              user.role === "admin"

                                ? "bg-purple-50 text-purple-700"

                                : "bg-slate-100 text-slate-600"

                            }`}

                          >

                            {user.role === "admin"

                              ? "Admin"

                              : "User"}

                          </span>

                        </td>



                        <td className="px-6 py-4">

                          <span

                            className={`inline-flex rounded-full px-3 py-1.5 text-xs font-bold ${

                              user.suspended

                                ? "bg-red-50 text-red-700"

                                : "bg-green-50 text-green-700"

                            }`}

                          >

                            {user.suspended

                              ? "Suspended"

                              : "Active"}

                          </span>

                        </td>



                        <td className="px-6 py-4">

                          <p className="whitespace-nowrap text-sm font-black text-slate-950">

                            {formatNaira(

                              user.currentBalance ??

                                user.walletBalance ??

                                user.wallet

                            )}

                          </p>

                          <p className="mt-1 whitespace-nowrap text-[11px] font-semibold text-slate-400">

                            Current balance

                          </p>

                        </td>



                        <td className="px-6 py-4">

                          <p className="whitespace-nowrap text-sm font-black text-emerald-600">

                            {formatNaira(user.totalDeposited)}

                          </p>

                          <p className="mt-1 whitespace-nowrap text-[11px] font-semibold text-slate-400">

                            Real deposits

                          </p>

                        </td>



                        <td className="px-6 py-4">

                          <p className={`whitespace-nowrap text-sm font-black ${Number(user.totalBonus) > 0 ? "text-blue-600" : "text-slate-400"}`}>

                            {formatNaira(user.totalBonus)}

                          </p>

                        </td>



                        <td className="px-6 py-4 text-sm font-semibold text-slate-500 dark:text-slate-400">

                          {formatDate(user.createdAt)}

                        </td>



                        <td className="relative px-6 py-4 text-right">

                          <button

                            type="button"

                            disabled={isWorking}

                            onClick={() =>

                              setOpenMenuId((current) =>

                                current === user._id

                                  ? null

                                  : user._id

                              )

                            }

                            aria-label="Open user actions"

                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-950 disabled:opacity-50"

                          >

                            {isWorking ? (

                              <LoaderCircle

                                className="animate-spin"

                                size={17}

                              />

                            ) : (

                              <MoreVertical size={18} />

                            )}

                          </button>



                          {openMenuId === user._id && (

                            <div className="absolute right-6 top-14 z-30 w-56 rounded-2xl border border-slate-200 bg-white p-2 text-left shadow-xl">

                              <button

                                type="button"

                                onClick={() =>

                                  adjustWallet(user, "credit")

                                }

                                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"

                              >

                                <WalletCards size={16} />

                                Credit wallet

                              </button>



                              <button

                                type="button"

                                onClick={() =>

                                  adjustWallet(user, "debit")

                                }

                                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"

                              >

                                <WalletCards size={16} />

                                Debit wallet

                              </button>



                              <button

                                type="button"

                                onClick={() => toggleRole(user)}

                                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"

                              >

                                <ShieldCheck size={16} />

                                {user.role === "admin"

                                  ? "Make regular user"

                                  : "Promote to admin"}

                              </button>



                              <button

                                type="button"

                                onClick={() => toggleStatus(user)}

                                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"

                              >

                                {user.suspended ? (

                                  <UserCheck size={16} />

                                ) : (

                                  <UserX size={16} />

                                )}



                                {user.suspended

                                  ? "Activate user"

                                  : "Suspend user"}

                              </button>



                              <div className="my-1 border-t border-slate-100" />



                              <button

                                type="button"

                                onClick={() => deleteUser(user)}

                                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-red-600 transition hover:bg-red-50"

                              >

                                <Trash2 size={16} />

                                Delete user

                              </button>

                            </div>

                          )}

                        </td>

                      </tr>

                    );

                  })}

                </tbody>

              </table>

            </div>



            {/* Mobile cards */}

            <div className="space-y-3 p-3 md:hidden">

              {users.map((user) => {

                const isWorking =

                  actionLoading === user._id;



                return (

                  <div key={user._id} className="rounded-2xl bg-slate-50 p-4">

                    <div className="flex items-start justify-between gap-3">

                      <div className="flex min-w-0 items-center gap-3">

                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">

                          {user.firstName?.[0] || "U"}

                          {user.lastName?.[0] || ""}

                        </div>



                        <div className="min-w-0">

                          <p className="truncate text-sm font-semibold text-slate-950">

                            {user.firstName} {user.lastName}

                          </p>



                          <p className="truncate text-xs text-slate-500">

                            {user.email}

                          </p>

                        </div>

                      </div>



                      <button

                        type="button"

                        disabled={isWorking}

                        onClick={() =>

                          setOpenMenuId((current) =>

                            current === user._id

                              ? null

                              : user._id

                          )

                        }

                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"

                      >

                        {isWorking ? (

                          <LoaderCircle

                            className="animate-spin"

                            size={17}

                          />

                        ) : (

                          <MoreVertical size={18} />

                        )}

                      </button>

                    </div>



                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${sourceInfo(user.registrationSource).className}`}>
                        {sourceInfo(user.registrationSource).label}
                      </span>


                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">

                        {user.role === "admin"

                          ? "Admin"

                          : "User"}

                      </span>



                      <span

                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${

                          user.suspended

                            ? "bg-red-50 text-red-700"

                            : "bg-green-50 text-green-700"

                        }`}

                      >

                        {user.suspended

                          ? "Suspended"

                          : "Active"}

                      </span>



                      <span className="px-1 py-1 text-[11px] font-medium text-slate-500">

                        {formatDate(user.createdAt)}

                      </span>

                    </div>



                    <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl bg-white px-3 py-2.5">

                      <div className="min-w-0">

                        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">

                          Current balance

                        </p>

                        <p className="mt-0.5 truncate text-sm font-bold text-slate-950">

                          {formatNaira(

                            user.currentBalance ??

                              user.walletBalance ??

                              user.wallet

                          )}

                        </p>

                      </div>



                      <div className="min-w-0 text-right">

                        <p className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">

                          Total deposited

                        </p>

                        <p className="mt-0.5 truncate text-sm font-bold text-emerald-600">

                          {formatNaira(user.totalDeposited)}

                        </p>

                        {Number(user.totalBonus) > 0 && (

                          <p className="mt-0.5 truncate text-xs font-bold text-blue-600">

                            +{formatNaira(user.totalBonus)} bonus

                          </p>

                        )}

                      </div>

                    </div>



                    {openMenuId === user._id && (

                      <div className="mt-3 grid gap-1.5 rounded-xl bg-white p-2">

                        <button

                          type="button"

                          onClick={() =>

                            adjustWallet(user, "credit")

                          }

                          className="rounded-lg bg-slate-50 px-3 py-2 text-left text-sm font-semibold text-slate-700"

                        >

                          Credit wallet

                        </button>



                        <button

                          type="button"

                          onClick={() =>

                            adjustWallet(user, "debit")

                          }

                          className="rounded-lg bg-slate-50 px-3 py-2 text-left text-sm font-semibold text-slate-700"

                        >

                          Debit wallet

                        </button>



                        <button

                          type="button"

                          onClick={() => toggleRole(user)}

                          className="rounded-lg bg-slate-50 px-3 py-2 text-left text-sm font-semibold text-slate-700"

                        >

                          {user.role === "admin"

                            ? "Make regular user"

                            : "Promote to admin"}

                        </button>



                        <button

                          type="button"

                          onClick={() => toggleStatus(user)}

                          className="rounded-lg bg-slate-50 px-3 py-2 text-left text-sm font-semibold text-slate-700"

                        >

                          {user.suspended

                            ? "Activate user"

                            : "Suspend user"}

                        </button>



                        <button

                          type="button"

                          onClick={() => deleteUser(user)}

                          className="rounded-xl bg-red-50 px-3 py-2.5 text-left text-sm font-semibold text-red-600"

                        >

                          Delete user

                        </button>

                      </div>

                    )}

                  </div>

                );

              })}

            </div>

          </>

        )}

      </section>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
        <span>Page {page} of {Math.max(1, pagination.totalPages || 1)} · {pagination.total || 0} users</span>
        <div className="flex gap-2">
          <button type="button" className="rounded-lg border border-slate-200 px-4 py-2 disabled:opacity-40" disabled={loading || page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
          <button type="button" className="rounded-lg border border-slate-200 px-4 py-2 disabled:opacity-40" disabled={loading || page >= (pagination.totalPages || 1)} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      </div>
    </div>

  );

}