import React, { useState, useEffect, useRef } from 'react';
import { Card, Space, Tag } from 'antd';
import { ClockCircleOutlined, CheckCircleOutlined, StopOutlined } from '@ant-design/icons';
import { api } from '../../api';
import { useSocketStore } from '../../store/useSocketStore';
import './CheckInPage.css';

function fmtElapsed(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${sec}`;
}

// Punching in/out here used to be a manual button a person could press from
// anywhere — that defeated the point of the biometric device (anyone could
// "check in" without actually being on-site). This page is now read-only:
// it just reflects whatever the jiSECURE/ADMS device already recorded, with
// a live-running timer while a check-in is open and no matching check-out yet.
export default function CheckInPage() {
  const [live, setLive] = useState(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const tickRef = useRef(null);

  const { socket } = useSocketStore();

  useEffect(() => {
    fetchLiveStatus();
    // 15s poll is just a fallback — the real-time path is the socket event
    // below, fired the moment a device punch is processed (no 15s lag).
    const poll = setInterval(fetchLiveStatus, 15000);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    if (!socket) return;
    socket.on('attendance:updated', fetchLiveStatus);
    return () => socket.off('attendance:updated', fetchLiveStatus);
  }, [socket]);

  useEffect(() => {
    clearInterval(tickRef.current);
    if (live?.status === 'checked-in') {
      const sessionStartMs = new Date(live.currentSessionStart).getTime();
      const bankedSeconds = (live.workedHoursBeforeThisSession || 0) * 3600;
      const tick = () => setElapsedSeconds(bankedSeconds + (Date.now() - sessionStartMs) / 1000);
      tick();
      tickRef.current = setInterval(tick, 1000);
    }
    return () => clearInterval(tickRef.current);
  }, [live]);

  const fetchLiveStatus = async () => {
    try {
      const res = await api.get('/attendance/live-status');
      setLive(res.data);
    } catch (err) {
      console.log('Live status error');
    }
  };

  const renderCard = () => {
    if (!live || live.status === 'no-employee-profile') {
      return (
        <Card className="check-in-card">
          <Space orientation="vertical" style={{ width: '100%', textAlign: 'center' }}>
            <p style={{ color: '#999' }}>No employee profile linked to this account yet.</p>
          </Space>
        </Card>
      );
    }

    if (live.status === 'not-checked-in') {
      return (
        <Card className="check-in-card">
          <Space orientation="vertical" style={{ width: '100%', textAlign: 'center' }}>
            <h2>Not Checked In Yet</h2>
            <p style={{ color: '#999' }}>Punch in on the biometric device to start your day — it reflects here automatically.</p>
          </Space>
        </Card>
      );
    }

    if (live.status === 'checked-in') {
      return (
        <Card className="check-in-card checked-in-card">
          <Space orientation="vertical" style={{ width: '100%', textAlign: 'center' }}>
            <h2 style={{ color: '#52c41a' }}><CheckCircleOutlined /> Checked In</h2>
            <div style={{ fontSize: 40, fontWeight: 'bold', color: '#52c41a', fontVariantNumeric: 'tabular-nums' }}>
              {fmtElapsed(elapsedSeconds)}
            </div>
            <p style={{ color: '#999', fontSize: 12 }}>Punch out on the device to stop the timer.</p>
          </Space>
        </Card>
      );
    }

    if (live.status === 'checked-out') {
      return (
        <Card className="check-in-card checked-out-card">
          <Space orientation="vertical" style={{ width: '100%', textAlign: 'center' }}>
            <h2 style={{ color: '#1890ff' }}><StopOutlined /> Punched Out</h2>
            <Tag color="blue">Day complete</Tag>
            <div style={{ fontSize: 28, fontWeight: 'bold', color: '#52c41a', marginTop: 15 }}>
              {(live.workedHours || 0).toFixed(2)} hours worked
            </div>
          </Space>
        </Card>
      );
    }
  };

  return (
    <div className="check-in-page">
      <h1 style={{ textAlign: 'center', marginBottom: 10 }}><ClockCircleOutlined /> My Attendance</h1>
      <p style={{ textAlign: 'center', color: '#999', marginBottom: 20 }}>Live from the biometric device — no manual punch needed here.</p>
      {renderCard()}
    </div>
  );
}
