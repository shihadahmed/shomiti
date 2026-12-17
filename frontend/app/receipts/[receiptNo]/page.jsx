'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useLang } from '@/lib/useLang';
import { QRCodeSVG } from 'qrcode.react';
import {
  Icon,
  LoadingSpinner,
  EmptyState,
} from '@/components/ui/common';

const TYPE_LABELS = {
  monthly: 'Monthly savings',
  half_yearly: 'Half-yearly savings',
  one_time: 'One-time savings',
};

const METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  bkash: 'bKash',
  nagad: 'Nagad',
  rocket: 'Rocket',
  card: 'Card',
  other: 'Other',
};

export default function ReceiptPage() {
  const params = useParams();
  const { tr, lang } = useLang();
  const receiptNo = params?.receiptNo;

  const [receipt, setReceipt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!receiptNo) {
      setError('Receipt number not provided');
      setLoading(false);
      return;
    }

    const fetchReceipt = async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_URL || '';
        const res = await fetch(`${baseUrl}/api/savings/receipts/${encodeURIComponent(receiptNo)}`, {
          cache: 'no-store',
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || 'Failed to fetch receipt');
        }
        setReceipt(data.data);
      } catch (err) {
        setError(err.message || 'Failed to load receipt');
      } finally {
        setLoading(false);
      }
    };

    fetchReceipt();
  }, [receiptNo]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (error || !receipt) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <EmptyState
          icon="alert"
          title={tr('receipt.notFound') || 'Receipt Not Found'}
          description={error || tr('receipt.notFoundDesc') || 'The requested receipt could not be found.'}
        />
      </div>
    );
  }

  const formatMoneyLocal = (paisa) => {
    if (!paisa) return 'BDT 0.00';
    const num = Number(paisa);
    if (isNaN(num)) return 'BDT 0.00';
    return `BDT ${(num / 100).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const formatDateLocal = (value) => {
    if (!value) return '-';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const getTypeLabel = (type) => {
    const key = TYPE_LABELS[type] || type;
    return tr(`savings.${type}`) || key;
  };

  const getMethodLabel = (method) => {
    const key = METHOD_LABELS[method] || method;
    return tr(`method.${method}`) || key;
  };

  const printReceipt = () => {
    window.print();
  };

  const qrUrl = typeof window !== 'undefined' ? window.location.href : '';

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-md mx-auto">
        {/* Receipt Card - matches PDF style */}
        <div className="bg-white rounded-xl shadow-lg overflow-hidden border border-gray-200" style={{ width: '100%', maxWidth: '360px' }}>
          {/* Header */}
          <div className="bg-teal-800 text-white p-5 text-center">
            <h1 className="text-lg font-bold tracking-tight">SHOPNONIR SOMOBAI SOMITEE</h1>
            <p className="text-xs opacity-80 mt-1">Dhaka, Bangladesh</p>
          </div>

          <div className="p-5 space-y-4">
            {/* Title */}
            <h2 className="text-center text-sm font-bold text-gray-900 uppercase tracking-wider">
              Savings Payment Receipt
            </h2>

            {/* Receipt No & Date */}
            <div className="border-t border-b border-dashed border-gray-300 py-3">
              <div className="flex justify-between text-xs">
                <div>
                  <p className="text-gray-500 uppercase tracking-wider">Receipt No</p>
                  <p className="font-mono font-bold text-gray-900">{receipt.receiptNo}</p>
                </div>
                <div className="text-right">
                  <p className="text-gray-500 uppercase tracking-wider">Date</p>
                  <p className="font-mono font-bold text-gray-900">{formatDateLocal(receipt.date)}</p>
                  <p className="text-gray-500 text-xs mt-1">{receipt.time}</p>
                </div>
              </div>
            </div>

            {/* Bill Information */}
            <div>
              <p className="text-xs font-bold text-teal-700 uppercase tracking-wider mb-2">Bill Information</p>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-500 uppercase tracking-wider text-xs">Member Name</span>
                  <span className="font-medium text-gray-900 text-right">{receipt.member?.name || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 uppercase tracking-wider text-xs">Member ID</span>
                  <span className="font-mono font-medium text-gray-900 text-right">{receipt.member?.code || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 uppercase tracking-wider text-xs">Phone</span>
                  <span className="font-mono font-medium text-gray-900 text-right">{receipt.member?.phone || '-'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 uppercase tracking-wider text-xs">Savings Type</span>
                  <span className="font-medium text-gray-900 text-right">{getTypeLabel(receipt.savings?.type)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 uppercase tracking-wider text-xs">Period</span>
                  <span className="font-mono font-medium text-gray-900 text-right">{receipt.savings?.period || '-'}</span>
                </div>
              </div>
            </div>

            {/* Dashed separator */}
            <div className="border-t border-dashed border-gray-300 my-2" />

            {/* Payment Information */}
            {receipt.payment && (
              <div>
                <p className="text-xs font-bold text-teal-700 uppercase tracking-wider mb-2">Payment Information</p>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500 uppercase tracking-wider text-xs">Method</span>
                    <span className="font-medium text-gray-900 text-right">{getMethodLabel(receipt.payment?.method)}</span>
                  </div>
                  {receipt.payment?.transactionRef !== '-' && (
                    <div className="flex justify-between">
                      <span className="text-gray-500 uppercase tracking-wider text-xs">Txn Ref</span>
                      <span className="font-mono text-xs text-gray-900 text-right">{receipt.payment.transactionRef}</span>
                    </div>
                  )}
                  {receipt.payment?.bankName !== '-' && (
                    <div className="flex justify-between">
                      <span className="text-gray-500 uppercase tracking-wider text-xs">Bank</span>
                      <span className="font-medium text-gray-900 text-right">{receipt.payment.bankName}</span>
                    </div>
                  )}
                  {receipt.payment?.senderNumber !== '-' && (
                    <div className="flex justify-between">
                      <span className="text-gray-500 uppercase tracking-wider text-xs">Sender</span>
                      <span className="font-mono text-xs text-gray-900 text-right">{receipt.payment.senderNumber}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Dashed separator */}
            <div className="border-t border-dashed border-gray-300 my-2" />

            {/* Amount Breakdown */}
            <div>
              <p className="text-xs font-bold text-teal-700 uppercase tracking-wider mb-2">Amount Breakdown</p>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-900">{getTypeLabel(receipt.savings?.type)}</span>
                  <span className="font-mono font-bold text-gray-900">{formatMoneyLocal(receipt.savings?.principal)}</span>
                </div>
                {Number(receipt.savings?.lateFee?.replace('BDT ', '').replace(/,/g, '') || 0) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-900">Late Fee</span>
                    <span className="font-mono font-bold text-gray-900">{formatMoneyLocal(receipt.savings?.lateFee)}</span>
                  </div>
                )}
                {receipt.savings?.lateFeeWaived && (
                  <p className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded text-center">
                    Late fee waived — historical migration entry
                  </p>
                )}
              </div>
            </div>

            {/* Total */}
            <div className="border-t border-dashed border-gray-300 py-3">
              <div className="flex justify-between">
                <span className="text-sm font-bold text-teal-700 uppercase tracking-wider">Total Paid</span>
                <span className="text-lg font-bold text-teal-800 font-mono">{formatMoneyLocal(receipt.savings?.total)}</span>
              </div>
            </div>

            {/* PAID Stamp */}
            <div className="flex justify-center my-4">
              <div className="relative">
                <div className="w-24 h-24 rounded-full border-2 border-teal-700 flex items-center justify-center">
                  <span className="text-teal-700 font-bold text-2xl tracking-widest">PAID</span>
                </div>
              </div>
            </div>

            {/* QR Code */}
            <div className="text-center pt-2 border-t border-dashed border-gray-300">
              <div className="inline-block p-2 bg-white border border-gray-200 rounded">
                {qrUrl && (
                  <QRCodeSVG
                    value={qrUrl}
                    size={96}
                    level="M"
                    includeMargin={true}
                    color="#0f766e"
                    bgColor="#ffffff"
                  />
                )}
              </div>
              <p className="text-xs text-gray-500 mt-2">Scan for online copy</p>
            </div>

            {/* Footer */}
            <div className="border-t border-dashed border-gray-300 pt-3 text-center text-xs text-gray-500 space-y-1">
              <p>Computer-generated. Generated on {formatDateLocal(new Date())}.</p>
              <p>Authorised signature</p>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-6 flex gap-3 justify-center">
          <button
            onClick={printReceipt}
            className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 text-white rounded-lg font-medium hover:bg-teal-800 transition-colors"
          >
            <Icon name="printer" className="h-4 w-4" />
            {tr('common.print') || 'Print'}
          </button>
          <a
            href={`/api/savings/payments/${receipt.paymentNo}/receipt`}
            className="inline-flex items-center gap-2 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-colors"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="download" className="h-4 w-4" />
            {tr('common.download') || 'Download PDF'}
          </a>
        </div>

        <p className="mt-6 text-center text-xs text-gray-500">
          {tr('receipt.verificationNote') || 'This is a verified receipt from Shopnonir Somobai Somitee.'}
        </p>
      </div>
    </div>
  );
}