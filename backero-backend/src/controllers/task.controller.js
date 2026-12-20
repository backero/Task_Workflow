const Task = require('../models/Task');
const TaskApproval = require('../models/TaskApproval');
const Notification = require('../models/Notification');
const ActivityLog = require('../models/ActivityLog');
const User = require('../models/User');
const Organization = require('../models/Organization');
const { asyncHandler, sendSuccess, sendError, paginate, paginateResponse } = require('../utils/helpers');
const { TASK_STATUS, SOCKET_EVENTS, ROLES, ROLE_HIERARCHY } = require('../utils/constants');
const { createNotification } = require('../services/notification.service');
const { sendTaskAssigned } = require('../services/whatsappCloud.service');
const { sendTaskNotificationEmail } = require('../services/email.service');
const { uploadBuffer } = require('../utils/cloudinary');

// GET /api/tasks
exports.getTasks = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, status, priority, department, assignedTo, platform, search, isOverdue, dateFrom, dateTo } = req.query;
  const { skip } = paginate(page, limit);

  const filter = { organizationId: req.user.organizationId };

  // Exclude archived tasks by default; include only when explicitly requested
  if (req.query.archived === 'true') {
    filter.isArchived = true;
  } else {
    filter.isArchived = { $ne: true };
  }

  // Role-based task visibility
  const userRole = req.user.role;
  const userLevel = ROLE_HIERARCHY[userRole] || 1;

  if (userLevel <= 2) {
    // member / team_lead: only their own tasks
    filter.$or = [{ assignedTo: req.user._id }, { assignedBy: req.user._id }, { watchers: req.user._id }];
  }
  // manager (3) and above: see all org tasks — no dept restriction

  // Fetch pending hub approval requests (admin only, explicit param)
  if (req.query.pendingHubApproval === 'true' && userLevel >= 4) {
    filter['hubApproval.status'] = 'pending';
    filter.pendingHubApproval = true;
  } else if (req.query.pendingManagerAssignment === 'true' && userLevel >= 4) {
    // Fetch tasks pending cross-manager assignment approval
    filter['pendingManagerAssignment.status'] = 'pending';
  } else {
    // Exclude pending hub drafts AND pending cross-manager assignments from regular board views
    filter.pendingHubApproval = { $ne: true };
    filter['pendingManagerAssignment.status'] = { $ne: 'pending' };
  }

  if (status) filter.status = status;
  if (priority) filter.priority = priority;
  if (department) filter.department = department;
  if (platform) filter.platform = platform;
  if (assignedTo) filter.assignedTo = assignedTo;
  if (isOverdue === 'true') filter.isOverdue = true;
  if (dateFrom || dateTo) {
    filter.dueDate = {};
    if (dateFrom) filter.dueDate.$gte = new Date(dateFrom);
    if (dateTo) filter.dueDate.$lte = new Date(dateTo);
  }
  if (search) {
    const esc = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchConds = [{ title: { $regex: esc, $options: 'i' } }, { description: { $regex: esc, $options: 'i' } }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchConds }];
      delete filter.$or;
    } else {
      filter.$or = searchConds;
    }
  }

  // Root-only filter (board view — exclude subtasks)
  if (req.query.rootOnly === 'true') {
    const rootConds = [{ parentTask: null }, { parentTask: { $exists: false } }];
    if (filter.$or) {
      filter.$and = [...(filter.$and || []), { $or: filter.$or }, { $or: rootConds }];
      delete filter.$or;
    } else if (filter.$and) {
      filter.$and.push({ $or: rootConds });
    } else {
      filter.$or = rootConds;
    }
  }

  const [tasks, total] = await Promise.all([
    Task.find(filter)
      .populate('assignedTo', 'firstName lastName avatar role department')
      .populate('assignedBy', 'firstName lastName avatar')
      .populate('reportingManager', 'firstName lastName')
      .populate('pendingManagerAssignment.requestedBy', 'firstName lastName')
      .populate('pendingManagerAssignment.pendingAssignee', 'firstName lastName department')
      .populate({ path: 'subTasks', select: 'title status dueDate progress assignedTo isOverdue', populate: { path: 'assignedTo', select: 'firstName lastName avatar' } })
      .sort({ priority: -1, dueDate: 1, createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean(),
    Task.countDocuments(filter),
  ]);

  sendSuccess(res, paginateResponse(tasks, total, page, limit));
});

// POST /api/tasks
exports.createTask = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const { title, description, department, assignedTo, priority, dueDate, estimatedHours, tags, taskType, platform, relatedTo, isRecurring, recurringConfig, parentTask, watchers, isDeptHub } = req.body;

  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;

  // Determine if this is a manager-initiated hub root task or a hub subtask
  let pendingHubApproval = false;
  let hubApprovalData;
  let isHubRoot = false;
  let isHubSubtask = false;

  if (userLevel === ROLE_HIERARCHY['manager'] && !parentTask && isDeptHub) {
    // Manager creating a dept hub root → pending admin approval
    pendingHubApproval = true;
    isHubRoot = true;
    hubApprovalData = { status: 'pending', requestedBy: req.user._id };
  }

  if (parentTask) {
    const parentTask_ = await Task.findOne({ _id: parentTask, organizationId: req.user.organizationId }).select('pendingHubApproval hubApproval');
    if (!parentTask_) return sendError(res, 'Parent task not found.', 404);
    if (parentTask_?.pendingHubApproval) {
      pendingHubApproval = true;
      isHubSubtask = true;
    }
  }

  // Validate assignee & department-based assignment rules
  let pendingManagerAssignmentData;
  let actualAssignedTo = assignedTo;

  if (assignedTo) {
    const assignee = await User.findOne({ _id: assignedTo, organizationId: req.user.organizationId });
    if (!assignee) return sendError(res, 'Assigned user not found in your organization.', 404);

    const isManagerAssigningToManager =
      userLevel === ROLE_HIERARCHY['manager'] &&
      ROLE_HIERARCHY[assignee.role] >= ROLE_HIERARCHY['manager'];

    if (isManagerAssigningToManager) {
      // Route through admin approval — store pending assignee, leave assignedTo empty
      pendingManagerAssignmentData = {
        status: 'pending',
        requestedBy: req.user._id,
        pendingAssignee: assignedTo,
        requestedAt: new Date(),
      };
      actualAssignedTo = undefined;
    } else if (userLevel === ROLE_HIERARCHY['manager'] && req.user.department && assignee.department !== req.user.department && !isHubSubtask) {
      // Cross-dept assignment to non-manager → still blocked
      return sendError(res, `Managers can only assign to members in their own department (${req.user.department}).`, 403);
    }
  }

  // DeptHub root — always auto-assign to org admin so it is never left unassigned
  const isDeptHubRoot = !!isDeptHub && !parentTask;
  if (isDeptHubRoot && !actualAssignedTo) {
    const org = await Organization.findById(req.user.organizationId).select('createdBy');
    actualAssignedTo = org?.createdBy || req.user._id;
    pendingManagerAssignmentData = undefined;
  }

  const task = await Task.create({
    organizationId: req.user.organizationId,
    title, description, department, assignedTo: actualAssignedTo, priority, dueDate, estimatedHours, tags, taskType, platform, relatedTo, isRecurring, recurringConfig, parentTask, watchers,
    assignedBy: req.user._id,
    reportingManager: req.user._id,
    isDeptHub: isDeptHubRoot,
    status: (actualAssignedTo && !pendingManagerAssignmentData) ? TASK_STATUS.ASSIGNED : TASK_STATUS.PENDING,
    createdBy: req.user._id,
    updatedBy: req.user._id,
    pendingHubApproval,
    hubApproval: hubApprovalData,
    pendingManagerAssignment: pendingManagerAssignmentData,
    activity: [{ action: 'Task created', performedBy: req.user._id, details: { title } }],
  });

  // If subtask, add to parent
  if (parentTask) {
    await Task.findByIdAndUpdate(parentTask, { $push: { subTasks: task._id } });
  }

  const populatedTask = await Task.findById(task._id)
    .populate('assignedTo', 'firstName lastName avatar role department')
    .populate('assignedBy', 'firstName lastName');

  // Notify admins when a manager requests hub approval
  if (isHubRoot) {
    const admins = await User.find({
      organizationId: req.user.organizationId,
      role: { $in: ['admin', 'super_admin', 'founder', 'chairman'] },
    }).select('_id');
    for (const admin of admins) {
      await createNotification({
        organizationId: req.user.organizationId,
        recipient: admin._id,
        title: 'Dept Hub Approval Requested',
        message: `${req.user.firstName} ${req.user.lastName} wants to create a Dept Hub: "${title}". Review and approve it on the Workflow Board.`,
        type: 'task',
        priority: 'high',
        actionUrl: '/workflow',
        reference: { model: 'Task', id: task._id },
        channels: { inApp: true, whatsapp: true },
      }, io);
    }
    return sendSuccess(res, { task: populatedTask }, 'Dept Hub submitted for admin approval', 201);
  }

  // Notify admins for cross-manager assignment approval
  if (pendingManagerAssignmentData) {
    const pendingAssignee = await User.findById(pendingManagerAssignmentData.pendingAssignee).select('firstName lastName department');
    const admins = await User.find({
      organizationId: req.user.organizationId,
      role: { $in: ['admin', 'super_admin', 'founder', 'chairman'] },
    }).select('_id');
    for (const admin of admins) {
      await createNotification({
        organizationId: req.user.organizationId,
        recipient: admin._id,
        title: 'Manager Assignment Approval Needed',
        message: `${req.user.firstName} ${req.user.lastName} wants to assign "${title}" to ${pendingAssignee?.firstName} ${pendingAssignee?.lastName} (${pendingAssignee?.department}). Review on the Workflow Board.`,
        type: 'task',
        priority: 'high',
        actionUrl: '/workflow',
        reference: { model: 'Task', id: task._id },
        channels: { inApp: true, whatsapp: true },
      }, io);
    }
    return sendSuccess(res, { task: populatedTask, pendingManagerAssignment: true }, 'Task submitted — assignment pending admin approval', 201);
  }

  // Notify assignee — in-app + WhatsApp (skip for pending hub subtasks, notify after approval)
  if (assignedTo && !pendingHubApproval) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: assignedTo,
      title: 'New Task Assigned',
      message: `"${title}" has been assigned to you by ${req.user.firstName} ${req.user.lastName}. Priority: ${priority || 'medium'}. Due: ${dueDate ? new Date(dueDate).toLocaleDateString('en-IN') : 'Not set'}`,
      type: 'task',
      priority: priority === 'critical' || priority === 'urgent' ? 'high' : 'medium',
      actionUrl: `/tasks/${task._id}`,
      reference: { model: 'Task', id: task._id },
      // sendTaskAssigned below delivers the richer WhatsApp message. Keep a
      // single WhatsApp notification per assignment while retaining the bell
      // notification in the application.
      channels: { inApp: true, whatsapp: false },
    }, io);

    // Fetch assignee for WA and email
    const assigneeUser = await User.findById(assignedTo).select('phone whatsapp email settings');

    if (assigneeUser) {
      // WhatsApp — send if user has a phone and hasn't opted out
      const waPhone = assigneeUser.whatsapp || assigneeUser.phone;
      if (waPhone && assigneeUser.settings?.notifications?.whatsapp !== false) {
        sendTaskAssigned(waPhone, {
          title,
          assignedByName: `${req.user.firstName} ${req.user.lastName}`,
          priority,
          department,
          dueDate,
          description,
          taskId: task._id,
        }).catch(() => {});
      }

      // Email — only if user has email notifications on and email is real
      const emailEnabled = assigneeUser.settings?.notifications?.email !== false;
      const hasRealEmail = assigneeUser.email && !assigneeUser.email.endsWith('@backero.internal');
      if (emailEnabled && hasRealEmail) {
        const taskUrl = `${process.env.FRONTEND_URL || 'https://workflow.backero.in'}/workflow/${task._id}`;
        sendTaskNotificationEmail(assigneeUser.email, {
          type: 'assigned',
          taskTitle: title,
          assignedByName: `${req.user.firstName} ${req.user.lastName}`,
          priority,
          dueDate,
          taskUrl,
        }).catch(() => {});
      }
    }
  }

  await ActivityLog.create({
    organizationId: req.user.organizationId,
    performedBy: req.user._id,
    action: 'task_created',
    module: 'task',
    reference: { model: 'Task', id: task._id, title: task.title },
    department,
  });

  // Emit real-time event
  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_CREATED, { task: populatedTask });

  sendSuccess(res, { task: populatedTask }, 'Task created successfully', 201);
});

// GET /api/tasks/:id/tree — full recursive subtask tree (max 5 levels)
exports.getTaskTree = asyncHandler(async (req, res) => {
  const orgId = req.user.organizationId;

  const populateNode = async (taskId, depth = 0) => {
    if (depth > 5) return null;
    const task = await Task.findOne({ _id: taskId, organizationId: orgId })
      .populate('assignedTo', 'firstName lastName avatar department role')
      .populate('assignedBy', 'firstName lastName')
      .lean();
    if (!task) return null;
    if (task.subTasks?.length) {
      const children = await Promise.all(task.subTasks.map((id) => populateNode(id, depth + 1)));
      task.subTasks = children.filter(Boolean);
    }
    return task;
  };

  const tree = await populateNode(req.params.id);
  if (!tree) return sendError(res, 'Task not found.', 404);
  sendSuccess(res, { task: tree });
});

// GET /api/tasks/:id
exports.getTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .populate('assignedTo', 'firstName lastName avatar role department phone whatsapp')
    .populate('assignedBy', 'firstName lastName avatar role')
    .populate('reportingManager', 'firstName lastName avatar')
    .populate('watchers', 'firstName lastName avatar')
    .populate('comments.author', 'firstName lastName avatar')
    .populate('activity.performedBy', 'firstName lastName')
    .populate('extensionRequests.requestedBy', 'firstName lastName')
    .populate('extensionRequests.reviewedBy', 'firstName lastName')
    .populate('parentTask', 'title status')
    .populate('subTasks', 'title status priority assignedTo');

  if (!task) return sendError(res, 'Task not found.', 404);
  sendSuccess(res, { task });
});

// PUT /api/tasks/:id
exports.updateTask = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  const userRole = req.user.role;
  const isEmployee = userRole === ROLES.MEMBER || userRole === ROLES.TEAM_LEAD;
  const isAssignee = task.assignedTo?.toString() === req.user._id.toString();

  // Employees can only update progress, attachments, comments, blockers
  const allowedForEmployee = ['progress', 'proofOfWork', 'blockers', 'actualHours'];
  const updates = req.body;

  if (isEmployee && !isAssignee) {
    return sendError(res, 'You can only update tasks assigned to you.', 403);
  }

  // Build safe update
  const safeUpdate = isEmployee
    ? Object.fromEntries(Object.entries(updates).filter(([k]) => allowedForEmployee.includes(k)))
    : updates;

  const previousStatus = task.status;
  const previousAssignedTo = task.assignedTo?.toString();

  // Track activity
  const activityEntry = {
    action: 'Task updated',
    performedBy: req.user._id,
    details: safeUpdate,
    previousValue: { status: task.status, progress: task.progress },
  };

  Object.assign(task, safeUpdate);
  // A manager can also move work to In Progress directly from the team board.
  // Treat that transition exactly like the employee's Start action, otherwise
  // a task can look active while never entering the two-hour update SLA.
  if (task.status === TASK_STATUS.IN_PROGRESS && previousStatus !== TASK_STATUS.IN_PROGRESS && !task.startDate) {
    task.startDate = new Date();
    task.lastUpdateAt = task.lastUpdateAt || task.startDate;
    if (!task.acknowledgedAt && task.assignedTo) {
      task.acknowledgedAt = task.startDate;
      task.acknowledgedBy = task.assignedTo;
    }
    activityEntry.details = { ...activityEntry.details, slaClockStarted: true };
  }
  task.updatedBy = req.user._id;
  task.activity.push(activityEntry);
  // Auto-archive root tasks (no parent) the moment they land on Completed/Achieved here too —
  // mirrors workflow.controller.js's complete/achieve endpoints so archiving is consistent no
  // matter which path a task's status came through.
  const justFinished = [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED].includes(task.status) && task.status !== previousStatus;
  if (justFinished && !task.parentTask) {
    task.isArchived = true;
    task.archivedAt = new Date();
  }
  await task.save();

  const populatedTask = await Task.findById(task._id)
    .populate('assignedTo', 'firstName lastName avatar')
    .populate('assignedBy', 'firstName lastName');

  io?.to(`task:${task._id}`).emit(SOCKET_EVENTS.TASK_UPDATED, { task: populatedTask });
  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: safeUpdate });

  // Notify new assignee when task is reassigned
  const newAssignedTo = safeUpdate.assignedTo?.toString();
  if (newAssignedTo && newAssignedTo !== previousAssignedTo) {
    // In-app notification
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: newAssignedTo,
      title: 'Task Assigned to You',
      message: `"${task.title}" has been assigned to you by ${req.user.firstName} ${req.user.lastName}. Priority: ${task.priority || 'medium'}. Due: ${task.dueDate ? new Date(task.dueDate).toLocaleDateString('en-IN') : 'Not set'}`,
      type: 'task',
      priority: task.priority === 'critical' || task.priority === 'urgent' ? 'high' : 'medium',
      actionUrl: `/tasks/${task._id}`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);

    // WhatsApp — send if user has a phone and hasn't opted out
    const assigneeUser = await User.findById(newAssignedTo).select('phone whatsapp settings');
    if (assigneeUser) {
      const waPhone = assigneeUser.whatsapp || assigneeUser.phone;
      if (waPhone && assigneeUser.settings?.notifications?.whatsapp !== false) {
        sendTaskAssigned(waPhone, {
          title: task.title,
          assignedByName: `${req.user.firstName} ${req.user.lastName}`,
          priority: task.priority,
          department: task.department,
          dueDate: task.dueDate,
          description: task.description,
          taskId: task._id,
        }).catch(() => {});
      }
    }
  }

  sendSuccess(res, { task: populatedTask }, 'Task updated successfully');
});

// GET /api/tasks/:id/approvals
exports.getTaskApprovals = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  const approvals = await TaskApproval.find({ taskId: req.params.id, organizationId: req.user.organizationId })
    .populate('requestedBy', 'firstName lastName avatar')
    .populate('reviewedBy', 'firstName lastName avatar')
    .sort({ requestedAt: -1 });

  sendSuccess(res, { approvals });
});

// POST /api/tasks/:id/request-completion
exports.requestCompletion = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const { notes, attachments } = req.body;

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  if (task.assignedTo?.toString() !== req.user._id.toString()) {
    return sendError(res, 'Only the assignee can request completion.', 403);
  }

  if (![TASK_STATUS.IN_PROGRESS, TASK_STATUS.ASSIGNED, TASK_STATUS.REOPENED, TASK_STATUS.CHANGES_REQUESTED].includes(task.status)) {
    return sendError(res, `Cannot request completion from status: ${task.status}`, 400);
  }

  // Prevent duplicate pending approvals
  const existingPending = await TaskApproval.findOne({ taskId: task._id, organizationId: req.user.organizationId, status: 'pending' });
  if (existingPending) return sendError(res, 'A completion request is already pending review.', 400);

  // Create approval request
  const approval = await TaskApproval.create({
    organizationId: req.user.organizationId,
    taskId: task._id,
    requestedBy: req.user._id,
    requestNotes: notes,
    attachments,
    status: 'pending',
    requestedAt: new Date(),
    round: task.rejectionCount + 1,
    createdBy: req.user._id,
  });

  task.status = TASK_STATUS.APPROVAL_PENDING;
  task.activity.push({ action: 'Completion requested', performedBy: req.user._id, details: { notes } });
  task.updatedBy = req.user._id;
  await task.save();

  const notifyUserId = task.reportingManager || task.assignedBy;
  const requesterLevel = ROLE_HIERARCHY[req.user.role] || 0;
  const approvalMsg = `${req.user.firstName} ${req.user.lastName} has requested completion for "${task.title}"`;

  if (requesterLevel >= ROLE_HIERARCHY['manager']) {
    // Manager submitting their own task → notify all admins/founders only
    const adminUsers = await User.find({
      organizationId: req.user.organizationId,
      role: { $in: [ROLES.SUPER_ADMIN, ROLES.CHAIRMAN, ROLES.FOUNDER, ROLES.ADMIN] },
      isActive: true,
    }).select('_id');
    for (const admin of adminUsers) {
      await createNotification({
        organizationId: req.user.organizationId,
        recipient: admin._id,
        title: '📋 Manager Task Completion Requested',
        message: approvalMsg,
        type: 'approval', priority: 'high',
        actionUrl: `/approvals/${approval._id}`,
        reference: { model: 'Task', id: task._id },
        channels: { inApp: true, whatsapp: true },
      }, io);
    }
  } else {
    // Member / team_lead submitting → notify assignedBy + all dept managers who can approve
    const notifySet = new Set();
    if (notifyUserId) notifySet.add(String(notifyUserId));

    const deptManagers = await User.find({
      organizationId: req.user.organizationId,
      role: 'manager',
      department: req.user.department,
      isActive: true,
    }).select('_id');
    deptManagers.forEach((m) => notifySet.add(String(m._id)));

    for (const recipientId of notifySet) {
      await createNotification({
        organizationId: req.user.organizationId,
        recipient: recipientId,
        title: '📋 Task Completion Requested',
        message: approvalMsg,
        type: 'approval', priority: 'high',
        actionUrl: `/approvals/${approval._id}`,
        reference: { model: 'Task', id: task._id },
        channels: { inApp: true, whatsapp: true },
      }, io);
    }
  }

  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_REVIEW_REQUESTED, { taskId: task._id, approval });

  sendSuccess(res, { approval }, 'Completion request submitted');
});

// POST /api/tasks/:id/daily-update
exports.addDailyUpdate = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const { content, progress, hoursWorked } = req.body;
  if (!content?.trim()) return sendError(res, 'Update content is required.', 400);

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  const isAssignee = task.assignedTo?.toString() === req.user._id.toString();
  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;
  if (!isAssignee && userLevel < 3) return sendError(res, 'You can only update tasks assigned to you.', 403);

  const attachments = [];
  for (const file of req.files || []) {
    const mime = file.mimetype || 'application/octet-stream';
    const resourceType = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') || mime.startsWith('audio/') ? 'video' : 'raw';
    const authenticated = ['application/pdf', 'application/zip', 'application/x-zip-compressed'].includes(mime);
    const uploaded = await uploadBuffer(file.buffer, { folder: `backero/task-updates/${task._id}`, resourceType, filename: file.originalname, authenticated });
    attachments.push({ url: uploaded.secure_url, name: file.originalname, type: mime, size: file.size });
  }

  task.comments.push({
    author: req.user._id,
    content: content.trim(),
    type: 'daily_update',
    progress: progress ?? task.progress,
    hoursWorked: hoursWorked || 0,
    attachments,
  });

  if (progress !== undefined) task.progress = Math.min(100, Math.max(0, Number(progress)));
  if (hoursWorked) task.actualHours = (task.actualHours || 0) + Number(hoursWorked);
  task.lastUpdateAt = new Date();
  task.lastUpdateReminderAt = undefined;
  task.missedUpdateCheckpoints = 0;
  if (task.status === 'Assigned') task.status = 'In Progress';

  task.activity.push({ action: 'daily_update', performedBy: req.user._id, details: { progress: task.progress } });
  await task.save();

  const populated = await Task.findById(task._id).populate('comments.author', 'firstName lastName avatar');
  const newUpdate = populated.comments[populated.comments.length - 1];

  io?.to(`task:${task._id}`).emit('daily_update_added', { taskId: task._id, update: newUpdate, progress: task.progress });

  // Notify assignedBy if different
  if (task.assignedBy?.toString() !== req.user._id.toString()) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: task.assignedBy,
      title: 'Task Update Posted',
      message: `${req.user.firstName} posted a daily update on "${task.title}"`,
      type: 'task',
      priority: 'low',
      actionUrl: `/tasks/my`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true },
    }, io);
  }

  sendSuccess(res, { update: newUpdate, task: { progress: task.progress, status: task.status } }, 'Update posted');
});

// When a deadline has passed, the responsible manager must record a concrete
// recovery ETA and plan. This keeps an overdue task accountable instead of
// merely showing a red badge.
exports.respondOverdueRecovery = asyncHandler(async (req, res) => {
  const { expectedCompletionAt, plan } = req.body || {};
  if (!expectedCompletionAt || !String(plan || '').trim()) return sendError(res, 'Expected completion time and recovery plan are required.', 400);
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  const level = ROLE_HIERARCHY[req.user.role] || 1;
  const ownsTask = String(task.assignedBy || '') === String(req.user._id) || String(task.reportingManager || '') === String(req.user._id);
  if (!ownsTask && level < ROLE_HIERARCHY.manager) return sendError(res, 'Only the responsible manager or an admin can submit the recovery response.', 403);
  task.overdueRecovery = {
    requestedAt: task.overdueRecovery?.requestedAt || new Date(), respondedAt: new Date(), respondedBy: req.user._id,
    expectedCompletionAt: new Date(expectedCompletionAt), plan: String(plan).trim().slice(0, 2000),
  };
  task.updatedBy = req.user._id;
  task.activity.push({ action: 'Overdue recovery plan submitted', performedBy: req.user._id, details: { expectedCompletionAt, plan: String(plan).trim().slice(0, 300) } });
  await task.save();
  if (task.assignedTo) await createNotification({ organizationId: req.user.organizationId, recipient: task.assignedTo, title: 'Manager recovery plan set', message: `A recovery ETA was set for "${task.title}". Continue work and post an update.`, type: 'task', priority: 'high', actionUrl: '/tasks/my', reference: { model: 'Task', id: task._id }, channels: { inApp: true, whatsapp: true } }, req.app.get('io'));
  sendSuccess(res, { overdueRecovery: task.overdueRecovery }, 'Recovery plan recorded');
});

// POST /api/tasks/:id/comment
exports.addComment = asyncHandler(async (req, res) => {
  const { content, isInternal, attachments } = req.body;

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  task.comments.push({ author: req.user._id, content, isInternal: isInternal || false, attachments });
  await task.save();

  const populatedTask = await Task.findById(task._id).populate('comments.author', 'firstName lastName avatar');
  const newComment = populatedTask.comments[populatedTask.comments.length - 1];

  req.app.get('io')?.to(`task:${task._id}`).emit('comment_added', { taskId: task._id, comment: newComment });

  sendSuccess(res, { comment: newComment }, 'Comment added');
});

// POST /api/tasks/:id/extension-request
exports.requestExtension = asyncHandler(async (req, res) => {
  const { requestedDueDate, reason } = req.body;
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (task.assignedTo?.toString() !== req.user._id.toString()) {
    return sendError(res, 'Only the assignee can request extension.', 403);
  }

  task.extensionRequests.push({
    requestedBy: req.user._id,
    originalDueDate: task.dueDate,
    requestedDueDate,
    reason,
    status: 'pending',
    requestedAt: new Date(),
  });
  await task.save();

  await createNotification({
    organizationId: req.user.organizationId,
    recipient: task.assignedBy,
    title: 'Extension Request',
    message: `${req.user.firstName} has requested an extension for "${task.title}"`,
    type: 'task',
    priority: 'medium',
    actionUrl: `/tasks/${task._id}`,
    reference: { model: 'Task', id: task._id },
    channels: { inApp: true, whatsapp: true },
  }, req.app.get('io'));

  sendSuccess(res, {}, 'Extension request submitted');
});

// GET /api/tasks/extension-requests — manager: tasks with pending extension requests
exports.getExtensionRequests = asyncHandler(async (req, res) => {
  const filter = {
    organizationId: req.user.organizationId,
    'extensionRequests.status': 'pending',
  };

  const level = ROLE_HIERARCHY[req.user.role] || 1;
  if (level === 3 && req.user.department) filter.department = req.user.department;

  const tasks = await Task.find(filter)
    .populate('assignedTo', 'firstName lastName avatar')
    .populate('assignedBy', 'firstName lastName')
    .populate('extensionRequests.requestedBy', 'firstName lastName')
    .select('title department status dueDate extensionRequests assignedTo assignedBy priority')
    .lean();

  const result = tasks.map((t) => ({
    ...t,
    extensionRequests: t.extensionRequests.filter((e) => e.status === 'pending'),
  }));

  sendSuccess(res, { tasks: result });
});

// PATCH /api/tasks/:id/extension-request/:reqId — manager approves or rejects
exports.reviewExtensionRequest = asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['approved', 'rejected'].includes(status)) {
    return sendError(res, 'Status must be approved or rejected.', 400);
  }

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId })
    .populate('assignedTo', 'firstName lastName');
  if (!task) return sendError(res, 'Task not found.', 404);

  const request = task.extensionRequests.id(req.params.reqId);
  if (!request) return sendError(res, 'Extension request not found.', 404);
  if (request.status !== 'pending') return sendError(res, 'This request has already been reviewed.', 400);

  request.status = status;
  request.reviewedBy = req.user._id;
  request.reviewedAt = new Date();

  if (status === 'approved') {
    task.dueDate = request.requestedDueDate;
    task.isOverdue = false;
    task.activity.push({
      action: `Deadline extended to ${new Date(request.requestedDueDate).toLocaleDateString('en-IN')}`,
      performedBy: req.user._id,
    });
  }

  task.updatedBy = req.user._id;
  await task.save();

  const notifMsg = status === 'approved'
    ? `Extension approved for "${task.title}" — new deadline: ${new Date(request.requestedDueDate).toLocaleDateString('en-IN')}`
    : `Extension request rejected for "${task.title}"`;

  await createNotification({
    organizationId: req.user.organizationId,
    recipient: task.assignedTo._id || task.assignedTo,
    title: `Extension Request ${status === 'approved' ? 'Approved' : 'Rejected'}`,
    message: notifMsg,
    type: 'task',
    priority: 'medium',
    actionUrl: `/tasks/${task._id}`,
    reference: { model: 'Task', id: task._id },
    channels: { inApp: true, whatsapp: true },
  }, req.app.get('io'));

  req.app.get('io')?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, {
    taskId: task._id,
    updates: { dueDate: task.dueDate },
  });

  sendSuccess(res, {}, `Extension request ${status}`);
});

// POST /api/tasks/:id/start — assignee marks task as In Progress
exports.acknowledgeTask = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (task.assignedTo?.toString() !== req.user._id.toString()) return sendError(res, 'Only the assignee can acknowledge this task.', 403);
  if (!['Assigned', 'In Progress', 'Changes Requested', 'Reopened'].includes(task.status)) return sendError(res, 'This task cannot be acknowledged in its current state.', 400);

  if (!task.acknowledgedAt) {
    task.acknowledgedAt = new Date();
    task.acknowledgedBy = req.user._id;
    task.updatedBy = req.user._id;
    task.activity.push({ action: 'Task acknowledged', performedBy: req.user._id, details: {} });
    await task.save();
    if (task.assignedBy?.toString() !== req.user._id.toString()) {
      await createNotification({
        organizationId: req.user.organizationId, recipient: task.assignedBy,
        title: 'Task Acknowledged', message: `${req.user.firstName} ${req.user.lastName} acknowledged "${task.title}".`,
        type: 'task', priority: 'low', actionUrl: `/tasks/${task._id}`,
        reference: { model: 'Task', id: task._id }, channels: { inApp: true },
      }, io);
    }
  }
  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { acknowledgedAt: task.acknowledgedAt } });
  sendSuccess(res, { acknowledgedAt: task.acknowledgedAt }, 'Task acknowledged');
});

exports.reportBlocker = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const description = String(req.body?.description || '').trim();
  if (!description) return sendError(res, 'Describe what is blocking this task.', 400);
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  const level = ROLE_HIERARCHY[req.user.role] || 1;
  if (task.assignedTo?.toString() !== req.user._id.toString() && level < ROLE_HIERARCHY.manager) return sendError(res, 'Only the assignee or a manager can report a blocker.', 403);
  task.blockers.push({ description, reportedBy: req.user._id, reportedAt: new Date(), isResolved: false });
  task.updatedBy = req.user._id;
  task.activity.push({ action: 'Blocker reported', performedBy: req.user._id, details: { description } });
  await task.save();
  if (task.assignedBy?.toString() !== req.user._id.toString()) {
    await createNotification({
      organizationId: req.user.organizationId, recipient: task.assignedBy,
      title: 'Task Blocked', message: `${req.user.firstName} reported a blocker on "${task.title}": ${description}`,
      type: 'task', priority: 'high', actionUrl: `/tasks/${task._id}`,
      reference: { model: 'Task', id: task._id }, channels: { inApp: true, whatsapp: true },
    }, io);
  }
  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { blockers: task.blockers } });
  sendSuccess(res, { blocker: task.blockers[task.blockers.length - 1] }, 'Blocker reported to the task owner');
});

exports.resolveBlocker = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  const level = ROLE_HIERARCHY[req.user.role] || 1;
  const isAssignee = task.assignedTo?.toString() === req.user._id.toString();
  if (!isAssignee && level < ROLE_HIERARCHY.manager) return sendError(res, 'Only the assignee or a manager can resolve a blocker.', 403);
  const blocker = task.blockers.id(req.params.blockerId);
  if (!blocker) return sendError(res, 'Blocker not found.', 404);
  if (!blocker.isResolved) {
    blocker.isResolved = true;
    blocker.resolvedAt = new Date();
    task.updatedBy = req.user._id;
    task.activity.push({ action: 'Blocker resolved', performedBy: req.user._id, details: { description: blocker.description } });
    await task.save();
  }
  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { blockers: task.blockers } });
  sendSuccess(res, { blocker }, 'Blocker resolved');
});

exports.startTask = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  if (task.assignedTo?.toString() !== req.user._id.toString()) {
    return sendError(res, 'Only the assignee can start this task.', 403);
  }
  if (task.status !== TASK_STATUS.ASSIGNED) {
    return sendError(res, `Cannot start a task with status: ${task.status}`, 400);
  }

  task.status = TASK_STATUS.IN_PROGRESS;
  task.startDate = new Date();
  if (!task.acknowledgedAt) {
    task.acknowledgedAt = new Date();
    task.acknowledgedBy = req.user._id;
    task.activity.push({ action: 'Task acknowledged', performedBy: req.user._id, details: { automatic: true } });
  }
  task.activity.push({ action: 'Task started', performedBy: req.user._id, details: {} });
  task.updatedBy = req.user._id;
  await task.save();

  const populatedTask = await Task.findById(task._id)
    .populate('assignedTo', 'firstName lastName avatar')
    .populate('assignedBy', 'firstName lastName');

  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { status: task.status } });

  // Notify assigner
  if (task.assignedBy?.toString() !== req.user._id.toString()) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: task.assignedBy,
      title: 'Task Started',
      message: `${req.user.firstName} ${req.user.lastName} has started working on "${task.title}"`,
      type: 'task', priority: 'low',
      actionUrl: `/tasks/${task._id}`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true },
    }, io);
  }

  sendSuccess(res, { task: populatedTask }, 'Task started');
});

// GET /api/tasks/attention — manager command-center data.  Health is derived
// server-side so every manager sees the same SLA logic: active work needs a
// meaningful update at least every two hours.
exports.getAttentionQueue = asyncHandler(async (req, res) => {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const terminal = [TASK_STATUS.COMPLETED, TASK_STATUS.ACHIEVED, TASK_STATUS.CANCELLED];
  const tasks = await Task.find({
    organizationId: req.user.organizationId,
    isArchived: { $ne: true },
    status: { $nin: terminal },
    pendingHubApproval: { $ne: true },
    'pendingManagerAssignment.status': { $ne: 'pending' },
  })
    .select('title department status priority dueDate progress assignedTo assignedBy reportingManager acknowledgedAt lastUpdateAt startDate createdAt blockers missedUpdateCheckpoints overdueRecovery')
    .populate('assignedTo', 'firstName lastName avatar department')
    .populate('assignedBy', 'firstName lastName')
    .populate('reportingManager', 'firstName lastName')
    .sort({ dueDate: 1, updatedAt: -1 })
    .lean();

  const counters = { active: tasks.length, blocked: 0, overdue: 0, dueToday: 0, unacknowledged: 0, stale: 0, awaitingReview: 0 };
  const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
  const items = tasks.map((task) => {
    const openBlockers = (task.blockers || []).filter((b) => !b.isResolved).length;
    const due = task.dueDate ? new Date(task.dueDate) : null;
    const overdue = !!due && due < now;
    const dueToday = !!due && due >= now && due <= todayEnd;
    const unacknowledged = !!task.assignedTo && !task.acknowledgedAt && task.status === TASK_STATUS.ASSIGNED;
    const freshnessBase = task.lastUpdateAt || task.startDate || task.createdAt;
    const stale = task.status === TASK_STATUS.IN_PROGRESS && !!freshnessBase && new Date(freshnessBase) < staleBefore;
    const awaitingReview = [TASK_STATUS.APPROVAL_PENDING, TASK_STATUS.UNDER_REVIEW].includes(task.status);
    if (openBlockers) counters.blocked += 1;
    if (overdue) counters.overdue += 1;
    if (dueToday) counters.dueToday += 1;
    if (unacknowledged) counters.unacknowledged += 1;
    if (stale) counters.stale += 1;
    if (awaitingReview) counters.awaitingReview += 1;
    const health = openBlockers ? 'blocked' : overdue ? 'overdue' : awaitingReview ? 'awaiting_review' : unacknowledged ? 'unacknowledged' : stale ? 'stale' : dueToday ? 'due_today' : 'on_track';
    const nextAction = openBlockers ? 'Remove blocker' : overdue ? 'Re-plan or approve extension' : awaitingReview ? 'Review submitted work' : unacknowledged ? 'Owner must acknowledge' : stale ? 'Request a work update' : dueToday ? 'Confirm today’s delivery' : 'No intervention needed';
    return { ...task, openBlockers, overdue, dueToday, unacknowledged, stale, awaitingReview, health, nextAction };
  });
  const priority = { blocked: 0, overdue: 1, awaiting_review: 2, unacknowledged: 3, stale: 4, due_today: 5, on_track: 6 };
  items.sort((a, b) => priority[a.health] - priority[b.health] || (a.dueDate ? new Date(a.dueDate) : Infinity) - (b.dueDate ? new Date(b.dueDate) : Infinity));
  sendSuccess(res, { counters, items, generatedAt: now.toISOString(), staleAfterHours: 2 });
});

// GET /api/tasks/analytics
exports.getAnalytics = asyncHandler(async (req, res) => {
  const { department, dateFrom, dateTo } = req.query;
  const orgId = req.user.organizationId;

  const filter = { organizationId: orgId };
  if (department) filter.department = department;
  if (dateFrom || dateTo) {
    filter.createdAt = {};
    if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
    if (dateTo) filter.createdAt.$lte = new Date(dateTo);
  }

  const [statusBreakdown, priorityBreakdown, departmentBreakdown, overdueTasks, completionRate] = await Promise.all([
    Task.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Task.aggregate([{ $match: filter }, { $group: { _id: '$priority', count: { $sum: 1 } } }]),
    Task.aggregate([{ $match: filter }, { $group: { _id: '$department', count: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } }]),
    Task.countDocuments({ ...filter, dueDate: { $lt: new Date() }, status: { $nin: ['Completed', 'Achieved', 'Cancelled'] } }),
    Task.aggregate([
      { $match: filter },
      { $group: { _id: null, total: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } },
    ]),
  ]);

  const total = completionRate[0]?.total || 0;
  const completed = completionRate[0]?.completed || 0;

  sendSuccess(res, {
    analytics: {
      statusBreakdown,
      priorityBreakdown,
      departmentBreakdown,
      overdueTasks,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
      totalTasks: total,
      completedTasks: completed,
    },
  });
});

// DELETE /api/tasks/:id  (recursive — deletes all subtasks too)
exports.archiveTask = asyncHandler(async (req, res) => {
  if (ROLE_HIERARCHY[req.user.role] < ROLE_HIERARCHY['manager']) {
    return sendError(res, 'Only managers and above can archive tasks.', 403);
  }
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  const unarchive = req.query.undo === 'true';
  task.isArchived = !unarchive;
  task.archivedAt = unarchive ? undefined : new Date();
  await task.save();

  sendSuccess(res, { isArchived: task.isArchived }, unarchive ? 'Task unarchived' : 'Task archived');
});

exports.deleteTask = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  if (ROLE_HIERARCHY[req.user.role] < ROLE_HIERARCHY['manager']) {
    return sendError(res, 'Only managers and above can delete tasks.', 403);
  }

  // Recursively collect all descendant IDs
  const collectIds = async (id) => {
    const t = await Task.findById(id).select('subTasks').lean();
    if (!t) return [];
    const nested = await Promise.all((t.subTasks || []).map(collectIds));
    return [id, ...nested.flat()];
  };
  const allIds = await collectIds(task._id);
  await Task.deleteMany({ _id: { $in: allIds } });

  // Remove this task from its parent's subTasks array
  if (task.parentTask) {
    await Task.findByIdAndUpdate(task.parentTask, { $pull: { subTasks: task._id } });
  }

  await ActivityLog.create({
    organizationId: req.user.organizationId,
    performedBy: req.user._id,
    action: 'task_deleted',
    module: 'task',
    reference: { model: 'Task', id: task._id, title: task.title },
  });

  sendSuccess(res, {}, 'Task deleted');
});

// POST /api/tasks/:id/hub-approve — admin approves a pending dept hub
exports.approveDeptHub = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;
  if (userLevel < ROLE_HIERARCHY['admin']) return sendError(res, 'Only admins can approve hub requests.', 403);

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (!task.pendingHubApproval || task.hubApproval?.status !== 'pending') {
    return sendError(res, 'No pending hub approval for this task.', 400);
  }

  const requestedBy = task.hubApproval.requestedBy;

  task.pendingHubApproval = false;
  task.hubApproval.status = 'approved';
  task.hubApproval.reviewedBy = req.user._id;
  task.hubApproval.reviewedAt = new Date();
  task.activity.push({ action: 'Dept Hub approved', performedBy: req.user._id });
  await task.save();

  // Activate all subtasks (remove pending flag)
  await Task.updateMany({ parentTask: task._id }, { $set: { pendingHubApproval: false } });

  const populatedTask = await Task.findById(task._id)
    .populate('assignedTo', 'firstName lastName avatar role department')
    .populate('assignedBy', 'firstName lastName')
    .populate('hubApproval.requestedBy', 'firstName lastName')
    .populate('hubApproval.reviewedBy', 'firstName lastName');

  // Notify the manager who requested
  if (requestedBy) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: requestedBy,
      title: 'Dept Hub Approved!',
      message: `Your Dept Hub "${task.title}" has been approved by ${req.user.firstName} ${req.user.lastName}. It is now live.`,
      type: 'task',
      priority: 'high',
      actionUrl: `/workflow/${task._id}`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { pendingHubApproval: false } });

  sendSuccess(res, { task: populatedTask }, 'Dept Hub approved successfully');
});

// POST /api/tasks/:id/hub-reject — admin rejects a pending dept hub
exports.rejectDeptHub = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;
  if (userLevel < ROLE_HIERARCHY['admin']) return sendError(res, 'Only admins can reject hub requests.', 403);

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (!task.pendingHubApproval || task.hubApproval?.status !== 'pending') {
    return sendError(res, 'No pending hub approval for this task.', 400);
  }

  const { notes } = req.body;
  const requestedBy = task.hubApproval.requestedBy;

  // Delete all subtasks (they were draft-only)
  const collectIds = async (id) => {
    const t = await Task.findById(id).select('subTasks').lean();
    if (!t) return [];
    const nested = await Promise.all((t.subTasks || []).map(sid => collectIds(sid)));
    return [id, ...nested.flat()];
  };
  const allSubIds = [];
  for (const subId of task.subTasks || []) {
    const ids = await collectIds(subId);
    allSubIds.push(...ids);
  }
  if (allSubIds.length) await Task.deleteMany({ _id: { $in: allSubIds } });

  task.pendingHubApproval = false;
  task.subTasks = [];
  task.hubApproval.status = 'rejected';
  task.hubApproval.notes = notes || '';
  task.hubApproval.reviewedBy = req.user._id;
  task.hubApproval.reviewedAt = new Date();
  task.status = TASK_STATUS.CANCELLED;
  await task.save();

  if (requestedBy) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: requestedBy,
      title: 'Dept Hub Rejected',
      message: `Your Dept Hub "${task.title}" was not approved${notes ? `: ${notes}` : '.'}`,
      type: 'task',
      priority: 'high',
      actionUrl: '/workflow',
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  sendSuccess(res, {}, 'Dept Hub rejected');
});

// POST /api/tasks/:id/manager-assign-approve — admin approves a cross-manager assignment
exports.approveManagerAssignment = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;
  if (userLevel < ROLE_HIERARCHY['admin']) return sendError(res, 'Only admins can approve manager assignments.', 403);

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (!task.pendingManagerAssignment || task.pendingManagerAssignment.status !== 'pending') {
    return sendError(res, 'No pending manager assignment for this task.', 400);
  }

  const { requestedBy, pendingAssignee } = task.pendingManagerAssignment;

  task.assignedTo = pendingAssignee;
  task.status = TASK_STATUS.ASSIGNED;
  task.pendingManagerAssignment.status = 'approved';
  task.pendingManagerAssignment.reviewedBy = req.user._id;
  task.pendingManagerAssignment.reviewedAt = new Date();
  task.activity.push({ action: 'Cross-manager assignment approved', performedBy: req.user._id });
  await task.save();

  const populatedTask = await Task.findById(task._id)
    .populate('assignedTo', 'firstName lastName avatar role department')
    .populate('assignedBy', 'firstName lastName')
    .populate('pendingManagerAssignment.requestedBy', 'firstName lastName')
    .populate('pendingManagerAssignment.pendingAssignee', 'firstName lastName department');

  // Notify Manager A (requester)
  if (requestedBy) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: requestedBy,
      title: 'Manager Assignment Approved',
      message: `Your task "${task.title}" assignment has been approved by ${req.user.firstName} ${req.user.lastName}.`,
      type: 'task', priority: 'high',
      actionUrl: `/workflow/${task._id}`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  // Notify Manager B (assignee)
  if (pendingAssignee) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: pendingAssignee,
      title: 'New Task Assigned',
      message: `"${task.title}" has been assigned to you (approved by ${req.user.firstName} ${req.user.lastName}).`,
      type: 'task', priority: 'high',
      actionUrl: `/workflow/${task._id}`,
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  io?.to(`org:${req.user.organizationId}`).emit(SOCKET_EVENTS.TASK_UPDATED, { taskId: task._id, updates: { assignedTo: pendingAssignee, status: TASK_STATUS.ASSIGNED } });

  sendSuccess(res, { task: populatedTask }, 'Manager assignment approved');
});

// POST /api/tasks/:id/manager-assign-reject — admin rejects a cross-manager assignment
exports.rejectManagerAssignment = asyncHandler(async (req, res) => {
  const io = req.app.get('io');
  const userLevel = ROLE_HIERARCHY[req.user.role] || 1;
  if (userLevel < ROLE_HIERARCHY['admin']) return sendError(res, 'Only admins can reject manager assignments.', 403);

  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);
  if (!task.pendingManagerAssignment || task.pendingManagerAssignment.status !== 'pending') {
    return sendError(res, 'No pending manager assignment for this task.', 400);
  }

  const { notes } = req.body;
  const { requestedBy } = task.pendingManagerAssignment;

  task.pendingManagerAssignment.status = 'rejected';
  task.pendingManagerAssignment.notes = notes || '';
  task.pendingManagerAssignment.reviewedBy = req.user._id;
  task.pendingManagerAssignment.reviewedAt = new Date();
  task.activity.push({ action: 'Cross-manager assignment rejected', performedBy: req.user._id });
  await task.save();

  if (requestedBy) {
    await createNotification({
      organizationId: req.user.organizationId,
      recipient: requestedBy,
      title: 'Manager Assignment Rejected',
      message: `The assignment for "${task.title}" was not approved${notes ? `: ${notes}` : '.'}`,
      type: 'task', priority: 'high',
      actionUrl: '/workflow',
      reference: { model: 'Task', id: task._id },
      channels: { inApp: true, whatsapp: true },
    }, io);
  }

  sendSuccess(res, {}, 'Manager assignment rejected');
});

// ── Time Tracker ──────────────────────────────────────────────────────────────

// GET /api/tasks/timer/active
exports.getActiveTimer = asyncHandler(async (req, res) => {
  const task = await Task.findOne({
    organizationId: req.user.organizationId,
    'activeTimer.user': req.user._id,
  }).select('_id title department activeTimer totalTrackedMs');

  if (!task) return sendSuccess(res, { activeTimer: null }, 'No active timer');

  sendSuccess(res, {
    activeTimer: {
      taskId: task._id,
      title: task.title,
      department: task.department,
      startedAt: task.activeTimer.startedAt,
      totalTrackedMs: task.totalTrackedMs,
    },
  }, 'Active timer found');
});

// POST /api/tasks/:id/timer/start
exports.startTimer = asyncHandler(async (req, res) => {
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  // If user has a timer running on another task, auto-stop it
  const otherTask = await Task.findOne({
    organizationId: req.user.organizationId,
    'activeTimer.user': req.user._id,
    _id: { $ne: task._id },
  });
  if (otherTask) {
    const durationMs = Date.now() - new Date(otherTask.activeTimer.startedAt).getTime();
    otherTask.timerSessions.push({ startedAt: otherTask.activeTimer.startedAt, stoppedAt: new Date(), durationMs, user: req.user._id });
    otherTask.totalTrackedMs = (otherTask.totalTrackedMs || 0) + durationMs;
    otherTask.activeTimer = undefined;
    await otherTask.save();
  }

  if (task.activeTimer?.user?.toString() === req.user._id.toString()) {
    return sendError(res, 'Timer is already running for this task.', 400);
  }

  task.activeTimer = { startedAt: new Date(), user: req.user._id };
  task.activity.push({ action: 'timer_started', performedBy: req.user._id });
  await task.save();

  sendSuccess(res, { activeTimer: task.activeTimer, totalTrackedMs: task.totalTrackedMs }, 'Timer started');
});

// POST /api/tasks/:id/timer/stop
exports.stopTimer = asyncHandler(async (req, res) => {
  const { note } = req.body;
  const task = await Task.findOne({ _id: req.params.id, organizationId: req.user.organizationId });
  if (!task) return sendError(res, 'Task not found.', 404);

  if (!task.activeTimer?.startedAt || task.activeTimer?.user?.toString() !== req.user._id.toString()) {
    return sendError(res, 'No active timer found for this task.', 400);
  }

  const startedAt = new Date(task.activeTimer.startedAt);
  const stoppedAt = new Date();
  const durationMs = stoppedAt - startedAt;

  task.timerSessions.push({ startedAt, stoppedAt, durationMs, user: req.user._id, note: note?.trim() || undefined });
  task.totalTrackedMs = (task.totalTrackedMs || 0) + durationMs;
  task.activeTimer = undefined;
  task.activity.push({ action: 'timer_stopped', performedBy: req.user._id, details: { durationMs } });
  await task.save();

  sendSuccess(res, {
    session: task.timerSessions[task.timerSessions.length - 1],
    totalTrackedMs: task.totalTrackedMs,
  }, 'Timer stopped');
});

// POST /api/tasks/fix-dept-hub-assignees — admin one-time patch: assign unassigned DeptHub roots to org admin
exports.fixDeptHubAssignees = asyncHandler(async (req, res) => {
  const userLevel = ROLE_HIERARCHY[req.user.role] || 0;
  if (userLevel < ROLE_HIERARCHY['admin']) return sendError(res, 'Admin only.', 403);

  const org = await Organization.findById(req.user.organizationId).select('createdBy');
  const adminId = org?.createdBy;
  if (!adminId) return sendError(res, 'Org admin not found.', 404);

  // Find DeptHub root tasks that are still unassigned:
  // — manager-created (hubApproval set) OR isDeptHub=true, no parentTask, no assignedTo
  const unassigned = await Task.find({
    organizationId: req.user.organizationId,
    assignedTo: { $in: [null, undefined] },
    parentTask: { $in: [null, undefined] },
    $or: [
      { isDeptHub: true },
      { 'hubApproval.status': { $exists: true } },
      { pendingHubApproval: true },
    ],
  }).select('_id title');

  if (!unassigned.length) return sendSuccess(res, { patched: 0 }, 'No unassigned DeptHub roots found.');

  await Task.updateMany(
    { _id: { $in: unassigned.map(t => t._id) } },
    { $set: { assignedTo: adminId, isDeptHub: true, status: TASK_STATUS.ASSIGNED } },
  );

  sendSuccess(res, { patched: unassigned.length, tasks: unassigned.map(t => t.title) }, `Patched ${unassigned.length} DeptHub root(s).`);
});
