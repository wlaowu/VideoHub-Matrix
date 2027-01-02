'use client';

import { useForm, SubmitHandler, FormProvider } from 'react-hook-form';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button, Input } from '@gitroom/frontend/components/matrix/ui';
import { useMemo, useState } from 'react';
import { classValidatorResolver } from '@hookform/resolvers/class-validator';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
type Inputs = {
  email: string;
  password: string;
  providerToken: '';
  provider: 'LOCAL';
};
export function Login() {
  // Matrix workspace is Chinese on the server as well as in the browser. The
  // upstream detector can still be resolving its cookie on first hydration.
  const t = useT(undefined, { lng: 'zh' });
  const [loading, setLoading] = useState(false);
  const resolver = useMemo(() => {
    return classValidatorResolver(LoginUserDto);
  }, []);
  const form = useForm<Inputs>({
    resolver,
    defaultValues: {
      providerToken: '',
      provider: 'LOCAL',
    },
  });
  const fetchData = useFetch();
  const onSubmit: SubmitHandler<Inputs> = async (data) => {
    setLoading(true);
    try {
      const login = await fetchData('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: data.email,
          password: data.password,
          provider: 'LOCAL',
        }),
      });
      if (!login.ok) {
        form.setError('email', {
          message: t('sign_in_failed', 'Sign in failed. Check your credentials and access.'),
        });
      }
    } catch {
      form.setError('email', {
        message: t('network_error', 'Connection failed. Please try again.'),
      });
    } finally {
      setLoading(false);
    }
  };
  return (
    <FormProvider {...form}>
      <form method="post" className="vh-login-form" onSubmit={form.handleSubmit(onSubmit)}>
        <div className="vh-auth-heading">
          <h1>{t('sign_in', '登录')}</h1>
          <p>使用矩阵管理员分配的账号进入工作区。</p>
        </div>
        <Input
          label={t('label_email', '电子邮件')}
          {...form.register('email')}
          type="email"
          autoComplete="username"
          spellCheck={false}
          placeholder="name@example.com"
        />
        <Input
          label={t('label_password', '密码')}
          {...form.register('password')}
          autoComplete="current-password"
          type="password"
          revealLabel="显示密码"
          placeholder="输入密码…"
        />
        <Button type="submit" loading={loading}>
          {t('sign_in_1', '登录')}
        </Button>
      </form>
    </FormProvider>
  );
}
