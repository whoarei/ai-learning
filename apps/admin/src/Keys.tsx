import { useState } from 'react'
import { Alert, App, Button, Input, Modal, Popconfirm, Segmented, Table, Tag } from 'antd'
import { Copy, KeyRound, Plus, ShieldCheck, Unplug } from 'lucide-react'
import { displayDate, type ClientRole } from '@learning/course'
import { api, type ClientKey, errorText, copyText } from './api'

export function KeysPage({
  keys,
  loading,
  refresh,
}: {
  keys: ClientKey[]
  loading: boolean
  refresh: () => Promise<void>
}) {
  const { message } = App.useApp()
  const [open, setOpen] = useState(false),
    [name, setName] = useState(''),
    [role, setRole] = useState<ClientRole>('reader')
  const [busy, setBusy] = useState(false),
    [secret, setSecret] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('全部')
  const active = keys.filter((k) => !k.revoked_at)
  const create = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    try {
      const result = await api.createKey(name.trim(), role)
      setSecret(result.token)
      setStatus('全部')
      await refresh()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    setOpen(false)
    setSecret('')
    setError('')
    setRole('reader')
    setName('')
  }
  const revoke = async (key: ClientKey) => {
    try {
      await api.revoke(key.id)
      message.success('已撤销「' + key.name + '」的访问权限。')
      await refresh()
    } catch (e) {
      message.error(errorText(e))
    }
  }
  return (
    <>
      <div className="intro">
        <div>
          <h1>客户端密钥</h1>
          <p>为每台设备单独授权。密钥撤销后，已下载的课程仍可离线使用。</p>
        </div>
        <Button type="primary" icon={<Plus size={17} />} onClick={() => setOpen(true)}>
          创建密钥
        </Button>
      </div>
      <div className="key-summary">
        <ShieldCheck />
        <div>
          <b>{active.length} 个有效密钥</b>
          <p>
            只读 {active.filter((k) => k.role === 'reader').length} 个，允许发布{' '}
            {active.filter((k) => k.role === 'publisher').length} 个。不要把管理员密钥填入客户端。
          </p>
        </div>
      </div>
      <section className="surface">
        <div className="bar">
          <Segmented value={status} options={['全部', '有效', '已撤销']} onChange={setStatus} />
        </div>
        <Table<ClientKey>
          rowKey="id"
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          loading={loading}
          dataSource={keys.filter(
            (k) => status === '全部' || (status === '有效' ? !k.revoked_at : !!k.revoked_at),
          )}
          scroll={{ x: 760 }}
          locale={{
            emptyText: (
              <div className="empty">
                <KeyRound />
                <h3>还没有符合条件的密钥</h3>
                <p>创建密钥后即可连接桌面客户端。</p>
              </div>
            ),
          }}
          columns={[
            { title: '设备名称', dataIndex: 'name', render: (v: string) => <b>{v}</b> },
            { title: '密钥前缀', dataIndex: 'prefix', render: (v: string) => <code>{v}…</code> },
            {
              title: '权限',
              dataIndex: 'role',
              render: (v: string) => (v === 'reader' ? '只读下载' : '下载与发布'),
            },
            {
              title: '状态',
              render: (_, v) => (
                <Tag color={v.revoked_at ? 'default' : 'green'} variant="filled">
                  {v.revoked_at ? '已撤销' : '有效'}
                </Tag>
              ),
            },
            { title: '创建时间', dataIndex: 'created_at', render: displayDate },
            {
              title: '操作',
              width: 120,
              render: (_, v) =>
                v.revoked_at ? (
                  <span title={displayDate(v.revoked_at)}>—</span>
                ) : (
                  <Popconfirm
                    title={'撤销「' + v.name + '」？'}
                    description="该密钥随即失效，无法恢复。"
                    okText="确认撤销"
                    cancelText="取消"
                    onConfirm={() => revoke(v)}
                  >
                    <Button size="small" danger type="link" icon={<Unplug size={15} />}>
                      撤销
                    </Button>
                  </Popconfirm>
                ),
            },
          ]}
        />
      </section>
      <Modal
        destroyOnHidden
        title={secret ? '密钥已生成' : '创建客户端密钥'}
        open={open}
        onCancel={close}
        closable={!busy && !secret}
        keyboard={!busy && !secret}
        mask={{ closable: false }}
        okText={secret ? '我已保存' : '生成密钥'}
        cancelText="取消"
        okButtonProps={{ disabled: !secret && !name.trim() }}
        cancelButtonProps={{ style: { display: secret ? 'none' : undefined }, disabled: busy }}
        confirmLoading={busy}
        onOk={() => (secret ? close() : void create())}
      >
        {error && <Alert showIcon title={error} type="error" />}
        {secret ? (
          <div className="stack">
            <Alert type="warning" showIcon title="完整密钥只显示这一次，请在关闭前保存。" />
            <label>
              访问密钥
              <Input.TextArea data-testid="issued-token" rows={2} readOnly value={secret} />
            </label>
            <Button
              icon={<Copy size={15} />}
              onClick={async () => {
                try {
                  await copyText(secret)
                  message.success('已复制密钥')
                } catch (e) {
                  message.error(errorText(e))
                }
              }}
            >
              复制密钥
            </Button>
            <p>
              在 Learning Studio 的「课程中心 → 连接设置」中，填入服务地址与此密钥。本机服务地址为{' '}
              <code>{location.origin}</code>，其他设备需要使用可达的 HTTPS 地址。
            </p>
          </div>
        ) : (
          <div className="stack">
            <label>
              设备名称
              <Input
                data-testid="key-name"
                placeholder="例如，书房电脑"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>访问权限</label>
            <Segmented
              block
              value={role}
              onChange={setRole}
              options={[
                { value: 'reader', label: '只读下载' },
                { value: 'publisher', label: '下载与发布' },
              ]}
            />
            <p>
              {role === 'reader'
                ? '可查阅并下载所有已上架课程。'
                : '可查阅、下载、新建课程，并发布由此密钥创建的课程的新版本。'}
            </p>
          </div>
        )}
      </Modal>
    </>
  )
}
