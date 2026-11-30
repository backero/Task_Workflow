import {useFocusEffect} from '@react-navigation/native';
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, Text, TextInput, View} from 'react-native';

import StatusBadge from '../components/StatusBadge';
import LoadingIndicator from '../components/ui/LoadingIndicator';
import {useGetTeamTodayQuery} from '../store/teamApi';
import type {TeamAttendanceRow} from '../types/models';
import {destructive, neutral, primary, radius, spacing, surface, text as textColor, typography} from '../theme/palette';

function formatTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : '—';
}

export default function TeamDashboardScreen(): React.JSX.Element {
  const {data: rows = [], isLoading, isError, refetch} = useGetTeamTodayQuery();
  const [search, setSearch] = useState('');

  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => r.full_name.toLowerCase().includes(q) || r.employee_code.toLowerCase().includes(q));
  }, [rows, search]);

  if (isLoading && rows.length === 0) {
    return (
      <View style={styles.centered}>
        <LoadingIndicator />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Team — Today</Text>
      <TextInput
        style={styles.search}
        placeholder="Search name or code…"
        placeholderTextColor={neutral[400]}
        value={search}
        onChangeText={setSearch}
        autoCapitalize="none"
      />
      <FlatList
        contentContainerStyle={styles.content}
        data={filtered}
        keyExtractor={item => item.employee_id}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void refetch()} tintColor={primary.base} />}
        ListEmptyComponent={
          isError ? (
            <Text style={styles.error}>Could not load today&apos;s team attendance.</Text>
          ) : (
            <Text style={styles.body}>No employees found.</Text>
          )
        }
        renderItem={({item}: {item: TeamAttendanceRow}) => (
          <View style={styles.row}>
            <View style={styles.rowLeft}>
              <Text style={styles.name} numberOfLines={1}>
                {item.full_name}
              </Text>
              <Text style={styles.meta} numberOfLines={1}>
                {item.employee_code}
                {item.department_name ? ` · ${item.department_name}` : ''}
              </Text>
              <Text style={styles.meta}>
                In: {formatTime(item.check_in)}  Out: {formatTime(item.check_out)}
              </Text>
            </View>
            {item.status ? <StatusBadge status={item.status} /> : <Text style={styles.meta}>No record</Text>}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: surface},
  content: {padding: spacing.lg},
  centered: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: surface},
  heading: {
    fontSize: typography.scale.h1.size,
    fontWeight: typography.scale.h1.weight as '600',
    color: textColor.primary,
    marginTop: spacing.xl,
    marginHorizontal: spacing.lg,
  },
  search: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: neutral[200],
    borderRadius: radius.input,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: typography.scale.body.size,
    color: textColor.primary,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: neutral[200],
  },
  rowLeft: {flex: 1, paddingRight: spacing.md},
  name: {fontSize: typography.scale.body.size, fontWeight: '600' as const, color: textColor.primary},
  meta: {fontSize: typography.scale.caption.size, color: textColor.secondary, marginTop: 2},
  body: {
    fontSize: typography.scale.body.size,
    color: textColor.secondary,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  error: {
    fontSize: typography.scale.body.size,
    color: destructive,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
});
