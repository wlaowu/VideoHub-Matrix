# 独立本机 AI：个人 HTTP 调用示例

对应来源 `local-ai-service/call_local.py` 的辅助调用示例，使用 Windows 上的 PowerShell 7 和 .NET HTTP 客户端。它调用现有 Rust 服务，不增加业务后台、Python 依赖或 Node 运行服务。

先运行 `npm.cmd run dev:ai`，在本项目自己的控制页完成订阅授权并复制**本机访问 Key**。默认地址是 `http://127.0.0.1:18765`；这是已确认的新项目端口。桌面软件的 API Key、软件登录令牌和上游 OAuth 令牌都不用于此示例。订阅通道与桌面 API Key＋软件 License 通道分别管理，不会自动切换。

下面函数只连接回环地址，不使用系统/环境代理，不跟随重定向。Key 以隐藏输入或 `SecureString` 传入，不写入命令行参数、脚本文件、输出或环境变量。请只对本人确认归属的本项目本机服务使用。

## 复制一次函数

```powershell
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding

function Invoke-LocalAiExample {
  [CmdletBinding()]
  param(
    [ValidateRange(1024, 65535)] [int] $Port = 18765,
    [string] $Model,
    [string] $Prompt = '请只回复：本机接口连接成功。',
    [switch] $ModelsOnly,
    [Security.SecureString] $LocalKey
  )

  if ($null -eq $LocalKey) {
    $LocalKey = Read-Host '请输入本人控制页的本机访问 Key' -AsSecureString
  }
  $plainKey = [Net.NetworkCredential]::new('', $LocalKey).Password
  if ([string]::IsNullOrWhiteSpace($plainKey)) {
    Write-Output '请先启动本机 AI 服务，并从本人控制页取得本机访问 Key。'
    return
  }

  $handler = [Net.Http.HttpClientHandler]::new()
  $handler.UseProxy = $false
  $handler.AllowAutoRedirect = $false
  $client = [Net.Http.HttpClient]::new($handler, $true)
  $client.Timeout = [Threading.Timeout]::InfiniteTimeSpan
  $base = "http://127.0.0.1:$Port/v1"

  function Send-LocalRequest($Method, $Path, $Body, $Seconds) {
    $request = [Net.Http.HttpRequestMessage]::new($Method, "$base$Path")
    $deadline = [Threading.CancellationTokenSource]::new()
    $response = $null
    try {
      $deadline.CancelAfter([TimeSpan]::FromSeconds($Seconds))
      $request.Headers.Authorization =
        [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $plainKey)
      if ($null -ne $Body) {
        $json = ConvertTo-Json -InputObject $Body -Depth 20 -Compress
        $request.Content = [Net.Http.StringContent]::new(
          $json, [Text.Encoding]::UTF8, 'application/json'
        )
      }
      $response = $client.SendAsync($request, $deadline.Token).GetAwaiter().GetResult()
      if ([int]$response.StatusCode -ne 200) {
        throw '本机接口返回失败状态。'
      }
      $text = $response.Content.ReadAsStringAsync($deadline.Token).GetAwaiter().GetResult()
      return ConvertFrom-Json -InputObject $text -ErrorAction Stop
    } finally {
      if ($null -ne $response) { $response.Dispose() }
      $request.Dispose()
      $deadline.Dispose()
    }
  }

  try {
    $catalog = Send-LocalRequest ([Net.Http.HttpMethod]::Get) '/models' $null 100
    if ($null -eq $catalog.data -or $catalog.data -isnot [Array]) {
      throw '本机模型列表格式不正确。'
    }
    $models = @($catalog.data)
    if ($ModelsOnly) {
      return ConvertTo-Json -InputObject @{ models = $models } -Depth 20
    }
    if ($models.Count -eq 0) {
      Write-Output '当前授权没有可用模型。'
      return
    }
    if (@($models | Where-Object {
      $_.id -isnot [string] -or [string]::IsNullOrWhiteSpace($_.id)
    }).Count -gt 0) {
      throw '本机模型编号格式不正确。'
    }
    if ([string]::IsNullOrWhiteSpace($Model)) {
      $preferred = @($models | Where-Object { $_.id -match 'luna|mini|nano' })
      $Model = if ($preferred.Count -gt 0) { $preferred[0].id } else { $models[0].id }
    }
    $result = Send-LocalRequest ([Net.Http.HttpMethod]::Post) '/responses' @{
      model = $Model
      input = $Prompt
    } 660
    $outputText = @(
      foreach ($item in $result.output) {
        foreach ($content in $item.content) {
          if ($content.type -eq 'output_text') { $content.text }
        }
      }
    ) -join "`n"
    ConvertTo-Json -InputObject @{
      model = $Model
      response_id = $result.id
      text = $outputText
      usage = $result.usage
      billing_route = 'chatgpt_plan'
    } -Depth 20
  } catch {
    # 不打印异常、请求对象或未校验的错误正文，避免回显凭据。
    Write-Output '本机接口未返回可确认的结果；没有自动重试。'
  } finally {
    $client.Dispose()
    $plainKey = $null
  }
}
```

## 读取模型，再明确调用

只读取本人当前授权的模型，不生成内容：

```powershell
Invoke-LocalAiExample -ModelsOnly
```

进行一次文字生成；不指定模型时，沿来源示例优先选择名称含 `luna`、`mini` 或 `nano` 的第一个模型，否则使用模型列表第一项：

```powershell
Invoke-LocalAiExample -Prompt '请只回复：本机接口连接成功。'
```

明确指定控制页实际列出的模型和本人设置的本机端口：

```powershell
Invoke-LocalAiExample -Port 18765 -Model '控制页中实际可用的模型 ID' -Prompt '你好'
```

模型读取最多等待100秒，文字生成最多等待660秒。失败、超时或无法解析结果时不会自动重试，也不会切换到外部 API。若生成结果不明，先在本人服务中核对，不能根据示例的失败提示判断“上游没有执行”。用量未提供时保留空值，不补为0。

此示例与来源的差别：来源脚本直接读取它自己的私有 Vault；这里通过控制页公开的本机 Key 输入，不把 Rust 内部 DPAPI 文件结构变成公共调用协议。没有新增正式 CLI 或后台接口。辅助示例验证只证明本机 HTTP 调用方式，真实订阅授权、撤销及生成仍按 [E-06 门槛](verification/migration-remaining-gates.md) 验收。

服务启动与配置见 [开发说明](development.md)，本轮实施与证据见 [非 Google 续接记录](worklog/WORK-20261031-non-google-followup.md)。
