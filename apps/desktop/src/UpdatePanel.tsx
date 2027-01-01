import { useState } from 'react'
import { ArrowDownToLine, CheckCircle2, CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react'
import { useStudio } from './workspace'
import { Modal } from './Modal'
import mark from '../../../design/mark.svg'

export function UpdatePanel() {
  const { updates, setPanel, busy, transition } = useStudio()
  const { info, phase, error, offer, transfer, check, install, automatic, autoCheck } = updates
  const [confirm, setConfirm] = useState(false)
  const locked = phase === 'saving' || phase === 'downloading' || phase === 'installing'
  const checking = phase === 'checking'
  const percent = transfer?.total
    ? Math.min(100, Math.floor((transfer.downloaded * 100) / transfer.total))
    : undefined
  const status = {
    idle: '通过 GitHub Releases 获取 Windows x64 正式版。',
    checking: '正在检查新版本…',
    current: '已是最新版本',
    available: '发现新版本 ' + (offer?.version ?? ''),
    saving: '正在保存学习草稿…',
    downloading: '正在下载并校验安装包…',
    installing: '签名验证通过，正在启动安装程序…',
    error,
  }[phase]
  return (
    <Modal
      title="应用更新"
      locked={locked}
      close={() => {
        if (!locked) setPanel(null)
      }}
    >
      <div className="app-update">
        <div className="update-identity">
          <img src={mark} width={46} height={46} alt="" />
          <div>
            <h3>Learning Studio</h3>
            <span data-testid="app-version">
              {info &&
                'v' + info.version + ' · Windows x64 · ' + (info.installed ? '安装版' : '免安装版')}
            </span>
          </div>
        </div>
        <div className={'update-status ' + phase}>
          <div className="row" role={phase === 'error' ? 'alert' : 'status'} data-testid="update-result">
            {(checking || locked) && <LoaderCircle className="spin" size={17} />}
            {phase === 'current' && <CheckCircle2 size={18} />}
            {phase === 'error' && <CircleAlert size={18} />}
            {status}
          </div>
          {phase === 'downloading' && (
            <div className="row">
              <progress aria-label="安装包下载进度" max={100} value={percent} />
              {percent !== undefined
                ? percent + '%'
                : ((transfer?.downloaded || 0) / 1048576).toFixed(1) + ' MB'}
            </div>
          )}
          {offer?.notes && !locked && <p className="update-notes">{offer.notes}</p>}
        </div>
        {phase === 'available' && confirm ? (
          <div className="update-consent">
            <h3>准备安装 v{offer?.version}</h3>
            <p>
              作业草稿及笔记会先保存。请复制需要保留的临时实验代码，关闭其他学习窗口和 AI 客户端中的 MCP
              服务。
            </p>
            <p>
              {info?.installed
                ? '验证成功后将退出当前窗口，覆盖安装并重新打开。'
                : '将安装新版并自动打开，原免安装目录会保留。请按新路径重新配置 MCP。'}
            </p>
            <div className="row right">
              <button className="btn" onClick={() => setConfirm(false)}>
                暂不安装
              </button>
              <button
                className="btn primary"
                data-testid="confirm-update"
                disabled={!!busy || transition}
                onClick={() => {
                  setConfirm(false)
                  void install()
                }}
              >
                保存并安装
              </button>
            </div>
          </div>
        ) : (
          !locked && (
            <>
              <label className="update-preference">
                <input
                  type="checkbox"
                  checked={automatic}
                  onChange={(e) => autoCheck(e.target.checked)}
                />
                启动时检查更新
              </label>
              <p className="update-caption">
                检查时只访问发布服务，不会上传学习记录。下载和安装前会征求你的确认。
              </p>
              <div className="row right">
                <button
                  className={'btn' + (!offer ? ' primary' : '')}
                  data-testid="check-update"
                  disabled={checking}
                  onClick={() => void check()}
                >
                  <RefreshCw size={16} />
                  {phase === 'error' ? '重试' : offer ? '重新检查' : '检查新版本'}
                </button>
                {offer && (
                  <button
                    className="btn primary"
                    data-testid="choose-update"
                    onClick={() => setConfirm(true)}
                  >
                    <ArrowDownToLine size={16} />
                    下载并安装
                  </button>
                )}
              </div>
            </>
          )
        )}
      </div>
    </Modal>
  )
}
