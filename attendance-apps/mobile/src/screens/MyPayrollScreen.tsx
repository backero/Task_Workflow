import React from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';

import LoadingIndicator from '../components/ui/LoadingIndicator';
import {useGetMyPayrollQuery} from '../store/payrollApi';
import type {PayrollRecord} from '../types/models';
import {neutral, primary, radius, spacing, surface, text as textColor, typography} from '../theme/palette';
import {attendanceStatusColors} from '../theme/statusColors';

function money(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], {day: '2-digit', month: 'short', year: 'numeric'});
}

function PayrollCard({record}: {record: PayrollRecord}): React.JSX.Element {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardDate}>{formatDate(record.created_at)}</Text>
        <View style={[styles.statusPill, record.is_finalized ? styles.statusFinalized : styles.statusDraft]}>
          <Text style={[styles.statusText, record.is_finalized ? styles.statusTextFinalized : styles.statusTextDraft]}>
            {record.is_finalized ? 'Finalized' : 'Draft'}
          </Text>
        </View>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Basic Earnings</Text>
        <Text style={styles.value}>{money(record.basic_earnings)}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Deductions</Text>
        <Text style={styles.value}>{money(record.deductions)}</Text>
      </View>
      <View style={[styles.row, styles.netRow]}>
        <Text style={styles.netLabel}>Net Salary</Text>
        <Text style={styles.netValue}>{money(record.net_salary)}</Text>
      </View>
    </View>
  );
}

export default function MyPayrollScreen(): React.JSX.Element {
  const {data: records, isLoading, isError, refetch} = useGetMyPayrollQuery();

  if (isLoading) {
    return (
      <View style={styles.centered}>
        <LoadingIndicator />
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.centered}>
        <Text style={styles.error}>Could not load your payroll records.</Text>
      </View>
    );
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={records ?? []}
      keyExtractor={item => item.id}
      renderItem={({item}) => <PayrollCard record={item} />}
      onRefresh={() => void refetch()}
      refreshing={false}
      ListHeaderComponent={<Text style={styles.heading}>My Payroll</Text>}
      ListEmptyComponent={<Text style={styles.empty}>No payroll records yet.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: neutral[50]},
  content: {padding: spacing.xl},
  centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: neutral[50]},
  heading: {
    fontSize: typography.scale.h1.size,
    fontWeight: typography.scale.h1.weight as '600',
    color: textColor.primary,
    marginBottom: spacing.lg,
  },
  error: {fontSize: typography.scale.body.size, color: textColor.secondary},
  empty: {fontSize: typography.scale.body.size, color: textColor.secondary, textAlign: 'center', marginTop: spacing.xl},
  card: {
    backgroundColor: surface,
    borderWidth: 1,
    borderColor: neutral[200],
    borderRadius: radius.card,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardHeader: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm},
  cardDate: {fontSize: typography.scale.h3.size, fontWeight: typography.scale.h3.weight as '500', color: textColor.primary},
  statusPill: {paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.badge},
  statusFinalized: {backgroundColor: attendanceStatusColors.PRESENT.bg},
  statusDraft: {backgroundColor: neutral[200]},
  statusText: {fontSize: typography.scale.caption.size, fontWeight: typography.weight.semibold as '600'},
  statusTextFinalized: {color: attendanceStatusColors.PRESENT.text},
  statusTextDraft: {color: neutral[600]},
  row: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3},
  label: {fontSize: typography.scale.body.size, color: textColor.secondary},
  value: {fontSize: typography.scale.body.size, color: textColor.primary},
  netRow: {marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: neutral[200]},
  netLabel: {fontSize: typography.scale.body.size, fontWeight: typography.weight.semibold as '600', color: textColor.primary},
  netValue: {fontSize: typography.scale.h3.size, fontWeight: typography.weight.semibold as '600', color: primary.base},
});
