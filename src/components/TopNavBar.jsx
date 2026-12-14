import React from 'react';
import {
  LayoutDashboard,
  Receipt,
  TrendingUp,
  Wallet,
} from 'lucide-react';

export default function TopNavBar({
  activeMainView,
  onSelectView,
  yearRangeLabel,
}) {
  const navItems = [
    {
      id: 'planner',
      label: 'Budget Planner',
      icon: LayoutDashboard,
    },
    {
      id: 'spend-tracker',
      label: 'Spend Tracker',
      icon: Receipt,
    },
    {
      id: 'multi-year',
      label: yearRangeLabel
        ? `Multi-Year Savings (${yearRangeLabel})`
        : 'Multi-Year Savings',
      icon: TrendingUp,
    },
    {
      id: 'accounts',
      label: 'Accounts',
      icon: Wallet,
    },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200/80 shadow-2xs">
      <nav
        aria-label="Primary navigation"
        className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white font-bold text-xs flex items-center justify-center shadow-xs">
            $
          </div>
          <span className="text-sm font-bold text-slate-900 tracking-tight">
            Budget App
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeMainView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectView(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
