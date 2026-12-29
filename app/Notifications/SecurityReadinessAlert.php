<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class SecurityReadinessAlert extends Notification implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;

    /** @param list<string> $checks */
    public function __construct(public array $checks)
    {
        $this->afterCommit();
    }

    /**
     * Get the notification's delivery channels.
     *
     * @return array<int, string>
     */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    /**
     * Get the mail representation of the notification.
     */
    public function toMail(object $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject('Security operations require attention')
            ->line('The application readiness monitor reported these checks:')
            ->line(implode(', ', $this->checks))
            ->line('Review the private security reports on the managed server. This message contains no resident information, credentials or raw logs.');
    }
}
